import {
  ConflictException,
  ForbiddenException,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AppDb } from '../db';
import type { Receipt } from '../ai/report-queue';
import { AiUsageService } from '../common/ai-usage.service';
import { redactPayload } from '../common/pii';
import type { Study } from './study';
import type { VerifiedAdvice } from './interpret';
import { studyFile, contentTypes } from './study-files';

type Advice = VerifiedAdvice & { total: number };
type Version = {
  id: string;
  revision: string;
  scope: string;
  created_at: Date;
  requested: string;
  advice: Advice;
};
type Snapshot = Omit<Study, 'rows'>;
const inProgress = () => new ServiceUnavailableException('洞察正在儲存，請稍後查看歷史版本。');
const present = (v: Version) => ({
  ...redactPayload(v.advice),
  revision: v.revision,
  reportId: v.id,
  generatedAt: new Date(v.created_at).toISOString(),
  scope: v.scope,
  requested: v.requested,
});

export class ReportHistory {
  constructor(private db: AppDb) {}
  async reserveProbe(admin: string, model: string) {
    const { rows } = await this.db.execute(sql`INSERT INTO external_probe_limits(model,last_run)
      SELECT ${model},clock_timestamp() FROM users WHERE id=${admin} AND role='admin'
      ON CONFLICT(model) DO UPDATE SET last_run=excluded.last_run
      WHERE external_probe_limits.last_run < clock_timestamp()-interval '15 minutes' RETURNING model`);
    if (!rows.length) throw new ConflictException('限管理員測試，每個模型每 15 分鐘一次。');
  }
  async chargeProbe(admin: string, tokens: number) {
    await this.db.transaction(async (tx) => {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('qw.report'),hashtext(${admin}))`);
      const usage = new AiUsageService(tx);
      if (
        !(await usage.checkQuota(admin, 'analyze_responses')).allowed ||
        !(await usage.checkTokenBudget(admin, tokens)).allowed
      )
        throw new ForbiddenException('今日 AI 額度已用完。');
      await usage.incrementUsage(admin, 'analyze_responses');
      await usage.incrementTokenUsage(admin, tokens);
    });
  }
  async list(owner: string, id: string, page: number) {
    const { rows } = await this.db.execute<Version>(sql`
      SELECT r.id,r.revision,r.scope,r.created_at,r.requested,r.advice FROM external_reports r
      JOIN external_campaigns c ON c.id=r.campaign
      WHERE c.id=${id} AND c.owner_id=${owner} AND r.advice IS NOT NULL
      ORDER BY r.created_at DESC,r.id LIMIT 6 OFFSET ${page * 5}`);
    return { items: rows.slice(0, 5).map(present), more: rows.length > 5 };
  }
  async verified(owner: string, id: string, revision: string, key?: string) {
    if (!key) return undefined;
    const [row] = (
      await this.db.execute<{ advice: Advice }>(sql`
      SELECT r.advice FROM external_reports r JOIN external_campaigns c ON c.id=r.campaign
      WHERE c.id=${id} AND c.owner_id=${owner} AND r.id=${key} AND r.revision=${revision}
        AND r.advice IS NOT NULL`)
    ).rows;
    if (!row) throw new ConflictException('找不到相符版本，請重新確認報告。');
    return redactPayload(row.advice);
  }
  async download(
    owner: string,
    id: string,
    key: string,
    format: 'pdf' | 'docx' | 'xlsx' | 'txt',
    style: 'business' | 'academic',
  ) {
    const [row] = (
      await this.db.execute<Version & { snapshot: Snapshot | null }>(sql`
      SELECT r.* FROM external_reports r JOIN external_campaigns c ON c.id=r.campaign
      WHERE c.id=${id} AND c.owner_id=${owner} AND r.id=${key} AND r.advice IS NOT NULL`)
    ).rows;
    if (!row) throw new NotFoundException('找不到此版本');
    const v = present(row);
    if (format === 'txt') {
      const lines = [
        '券問 · ' + (v.model === 'local' ? '本地摘要' : v.model),
        v.generatedAt + ' · ' + v.total + ' 份',
        ...v.items.flatMap((a) => ['', 'Q' + a.number + ' ' + a.title, a.evidence, a.action]),
      ];
      return { type: 'text/plain; charset=utf-8', bytes: Buffer.from('\uFEFF' + lines.join('\n')) };
    }
    if (!row.snapshot) throw new NotFoundException('此版本只提供摘要檔。');
    return {
      type: contentTypes[format],
      bytes: await studyFile({ ...row.snapshot, rows: [] }, format, style, v),
    };
  }

  // The pending row is a short lease, never a long-running transaction around an AI call.
  async generate(
    owner: string,
    id: string,
    revision: string,
    requested: string,
    snapshot: Snapshot | null,
    produce: () => Promise<{ advice: Advice; tokens: number }>,
    commit?:Receipt,
  ) {
    const scope = snapshot?.data.scope ?? 'basic';
    const match = sql`campaign=${id} AND revision=${revision} AND requested=${requested}`;
    const reservation = await this.db.transaction(async (tx) => {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('qw.external.report'),hashtext(${id}))`);
      if (
        !(await tx.execute(sql`SELECT 1 FROM external_campaigns WHERE id=${id} AND owner_id=${owner}`)).rows
          .length
      )
        throw new NotFoundException();
      const [previous] = (
        await tx.execute<Version>(sql`SELECT id,scope,requested,revision,created_at,advice
        FROM external_reports WHERE ${match} AND advice->>'model'<>'local'
          AND created_at>clock_timestamp()-interval '20 minutes' ORDER BY created_at DESC LIMIT 1`)
      ).rows;
      if (previous) return { cached: previous };
      await tx.execute(sql`DELETE FROM external_reports WHERE campaign=${id} AND advice IS NULL
        AND created_at<=clock_timestamp()-interval '150 seconds'`);
      const [job] = (
        await tx.execute<{ id: string }>(sql`INSERT INTO external_reports(campaign,revision,requested,scope)
        VALUES(${id},${revision},${requested},${scope}) ON CONFLICT DO NOTHING RETURNING id`)
      ).rows;
      if (!job) throw inProgress();
      return { job };
    });
    if (reservation.cached) return { ...present(reservation.cached), cached: true };
    const job = reservation.job!.id;
    try {
      const { advice, tokens } = await produce();
      return await this.db.transaction(async (tx) => {
        await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('qw.report'),hashtext(${owner}))`);
        if (
          !(
            await tx.execute(
              sql`SELECT 1 FROM external_campaigns WHERE id=${id} AND owner_id=${owner} FOR SHARE`,
            )
          ).rows.length
        )
          throw new NotFoundException();
        if (advice.model !== 'local') {
          const usage = new AiUsageService(tx);
          if (
            !(await usage.checkQuota(owner, 'analyze_responses')).allowed ||
            !(await usage.checkTokenBudget(owner, tokens)).allowed
          )
            throw new ForbiddenException('今日 AI 額度已用完，請查看歷史版本。');
          await usage.incrementUsage(owner, 'analyze_responses');
          await usage.incrementTokenUsage(owner, tokens);
        } else {
          const [old] = (
            await tx.execute<Version>(sql`SELECT id,scope,requested,revision,created_at,advice
            FROM external_reports WHERE ${match} AND advice=${JSON.stringify(redactPayload(advice))}::jsonb
              ORDER BY created_at DESC LIMIT 1`)
          ).rows;
          if (old) {
            await tx.execute(sql`DELETE FROM external_reports WHERE id=${job} AND advice IS NULL`);
            return { ...present(old), cached: true };
          }
        }
        // Persist only aggregate statistics. Do not retain respondent rows or a second SAV data set.
        const [saved] = (
          await tx.execute<Version>(sql`UPDATE external_reports
          SET advice=${JSON.stringify(redactPayload(advice))}::jsonb,
          snapshot=${snapshot ? JSON.stringify(snapshot) : null}::jsonb, created_at=clock_timestamp()
          WHERE id=${job} AND advice IS NULL AND created_at>clock_timestamp()-interval '150 seconds'
          RETURNING id,revision,scope,requested,created_at,advice`)
        ).rows;
        if (!saved) throw inProgress();
        const response=present(saved);
        await commit?.(tx,response);
        return response;
      });
    } catch (err) {
      await this.db
        .execute(sql`DELETE FROM external_reports WHERE id=${job} AND advice IS NULL`)
        .catch(() => undefined);
      throw err;
    }
  }
}

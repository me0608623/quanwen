import {
  ConflictException,
  HttpException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { createHash } from 'node:crypto';
import { DB, type AppDb, type DbExecutor } from '../db';
import { redactPayload } from '../common/pii';

export const jobsEnabled = () => process.env.QUANWEN_PREVIEW === '1' || process.env.USE_PG_MEM === 'true';
type Kind = 'survey' | 'external';
type Job = { id: string; owner: string; subject: string; kind: Kind; input: unknown; attempt: number };
export type Receipt = (tx: DbExecutor, value: unknown) => Promise<void>;
type Handler = (job: Job, commit: Receipt) => Promise<unknown>;
const missing = () => new NotFoundException('找不到報告工作');
const retry = new Error('retry aggregate');
const local = (value: unknown) => {
  const result = value as { model?: string; fallbackReason?: string };
  return result?.model === 'local' || !!result?.fallbackReason;
};
const unavailable = (value: unknown) => {
  const result = value as { model?: string; reason?: string; fallbackReason?: string };
  return (
    result?.fallbackReason === 'unavailable' ||
    (result?.model === 'local' && result.reason === '未取得可驗證的 AI 結果')
  );
};

@Injectable()
export class ReportQueue {
  private handlers = new Map<Kind, Handler>();
  private timer?: NodeJS.Timeout;
  private working = false;
  constructor(@Inject(DB) private readonly db: AppDb) {}
  register(kind: Kind, run: Handler) {
    this.handlers.set(kind, run);
  }
  onApplicationBootstrap() {
    if (!jobsEnabled()) return;
    this.timer = setInterval(() => this.wake(), 15000);
    this.timer.unref();
    this.wake();
  }
  onModuleDestroy() {
    clearInterval(this.timer);
    this.timer = undefined;
  }
  private wake() {
    if (!this.timer || this.working) return;
    this.working = true;
    void this.tick()
      .catch(() => {
        Logger.warn('報告排程暫時無法執行，將自動重試', 'ReportQueue');
        return false;
      })
      .then((more) => {
        this.working = false;
        if (more && this.timer) setImmediate(() => this.wake());
      });
  }
  private async authorize(db: DbExecutor, owner: string, kind: Kind, subject: string) {
    if (!jobsEnabled()) throw missing();
    const check =
      kind === 'survey'
        ? sql`SELECT 1 FROM surveys WHERE id=${subject} AND surveyor_id=${owner}`
        : sql`SELECT 1 FROM external_campaigns WHERE id=${subject} AND owner_id=${owner}`;
    if (!(await db.execute(check)).rows.length) throw missing();
  }
  async submit(owner: string, kind: Kind, subject: string, input: unknown) {
    // Only validated options, never client prompts, response rows, credentials or statistics.
    const key = createHash('sha256')
      .update(JSON.stringify([owner, kind, subject, input]))
      .digest('hex');
    const job = await this.db.transaction(async (tx) => {
      await this.authorize(tx, owner, kind, subject);
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('qw.queue'),hashtext(${owner}))`);
      const [same] = (
        await tx.execute<{
          id: string;
        }>(sql`SELECT id FROM preview_ai_jobs WHERE owner=${owner} AND fingerprint=${key}
        AND (state IN ('queued','running','retry') OR (state='done' AND updated_at>now()-interval '60 seconds')) ORDER BY created_at DESC LIMIT 1`)
      ).rows;
      if (same) return same.id;
      const [full] = (
        await tx.execute(
          sql`SELECT 1 FROM preview_ai_jobs WHERE owner=${owner} AND state IN ('queued','running','retry') OFFSET 2 LIMIT 1`,
        )
      ).rows;
      if (full) throw new ConflictException('已有兩份報告排隊，請等候完成。');
      const [row] = (
        await tx.execute<{ id: string }>(sql`INSERT INTO preview_ai_jobs(owner,subject,kind,input,fingerprint)
        VALUES(${owner},${subject},${kind},${JSON.stringify(input)}::jsonb,${key}) RETURNING id`)
      ).rows;
      return row.id;
    });
    this.wake();
    return { job };
  }
  async status(owner: string, where: { id: string } | { kind: Kind; subject: string }) {
    if (!jobsEnabled()) throw missing();
    const exact = 'id' in where;
    const clause = exact ? sql`id=${where.id}` : sql`subject=${where.subject} AND kind=${where.kind}`;
    const [job] = (
      await this.db.execute<Job & { state: string; result: unknown }>(sql`
      SELECT id,kind,subject,state,attempt,updated_at,coalesce(result->>'model'='local' OR result ? 'fallbackReason',false) AS local,${exact ? sql`result` : sql`NULL AS result`}
      FROM preview_ai_jobs WHERE owner=${owner} AND ${clause} AND updated_at>now()-interval '24 hours'
      ORDER BY (state IN ('queued','running','retry')) DESC,created_at DESC LIMIT 1`)
    ).rows;
    if (!job) {
      if (exact) throw missing();
      return { state: 'idle' };
    }
    await this.authorize(this.db, owner, job.kind, job.subject);
    return job;
  }
  private async finish(tx: DbExecutor, job: Job, value: unknown, state: 'done' | 'failed') {
    if (state === 'done') await this.authorize(tx, job.owner, job.kind, job.subject);
    const message =
      state === 'failed'
        ? '報告未完成，請確認樣本與額度後重試。'
        : local(value)
          ? '已完成本地摘要，未扣 AI 額度。'
          : '報告已完成，請至歷史報告查看。';
    const href =
      job.kind === 'external' ? '/dashboard/external' : '/dashboard/surveys/' + job.subject + '/stats';
    const changed = await tx.execute(sql`UPDATE preview_ai_jobs SET state=${state},updated_at=now(),
      result=${value == null ? null : JSON.stringify(redactPayload(value))}::jsonb
      WHERE id=${job.id} AND attempt=${job.attempt} AND state='running' RETURNING id`);
    if (!changed.rows.length) throw missing();
    await tx.execute(sql`INSERT INTO notifications(user_id,type,title,body,metadata)
      VALUES(${job.owner},'system','問卷分析進度',${message},${JSON.stringify({ kind: 'report_job', job: job.id, href })}::jsonb)`);
  }
  async tick() {
    if (!jobsEnabled()) return false;
    const [job] = (
      await this.db.execute<Job>(sql`WITH next AS (
      SELECT id FROM preview_ai_jobs WHERE state IN ('queued','retry','running') AND due<=clock_timestamp()
      ORDER BY due,created_at FOR UPDATE SKIP LOCKED LIMIT 1)
      UPDATE preview_ai_jobs j SET state='running',attempt=attempt+1,due=now()+interval '180 seconds',updated_at=now()
      FROM next WHERE j.id=next.id RETURNING j.id,owner,subject,kind,input,attempt`)
    ).rows;
    if (!job) {
      await this.db.execute(
        sql`DELETE FROM preview_ai_jobs WHERE state IN ('done','failed') AND updated_at<now()-interval '24 hours'`,
      );
      return false;
    }
    let recorded = false;
    const commit: Receipt = async (tx, value) => {
      if (job.attempt === 1 && unavailable(value)) throw retry;
      await this.finish(tx, job, value, 'done');
      recorded = true;
    };
    try {
      const handler = this.handlers.get(job.kind);
      if (!handler || job.attempt > 2) throw missing();
      await this.authorize(this.db, job.owner, job.kind, job.subject);
      const value = await handler(job, commit);
      // Cache hits and non-persisted local summaries have no charge to pair with a receipt.
      if (!recorded) await this.db.transaction((tx) => commit(tx, value));
    } catch (e) {
      if (job.attempt < 2 && (!(e instanceof HttpException) || e.getStatus() >= 500)) {
        await this.db
          .execute(sql`UPDATE preview_ai_jobs SET state='retry',updated_at=now(),due=now()+interval '60 seconds'
          WHERE id=${job.id} AND state='running' AND attempt=${job.attempt}`);
      } else {
        await this.db.transaction((tx) => this.finish(tx, job, null, 'failed'));
      }
    }
    return true;
  }
}

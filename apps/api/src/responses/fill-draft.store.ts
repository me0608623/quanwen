import { BadRequestException, ForbiddenException, Inject, Injectable, PreconditionFailedException } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { createHash, randomBytes } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { CryptoService } from '../common/crypto.service';
import { clearDraftNotice } from './draft-reminders';
import { FillProgress, listUnfinished, type ListInput } from './unfinished';
import { DB, type AppDb, type DbExecutor } from '../db';
import type { SubmitResponseDto } from './dto/submit-response.dto';

const revision = z.string().uuid();
const scope = z.string().regex(/^[a-f0-9]{64}$/);
export const FillCommand = z.discriminatedUnion('op', [
  z.object({ op: z.literal('read'), scope }),
  z.object({
    op: z.literal('save'), scope, pendingItem: z.string().uuid().optional(), base: revision.nullable(), revision,
    snapshot: z.object({
      startedAt: z.string().datetime(), startToken: z.string().max(100).optional(),
      progress: FillProgress.optional(),
      page: z.string().max(256).optional(), answers: z.record(z.string().max(64), z.unknown()),
    }).nullable(),
  }),
  z.object({ op: z.literal('issue'), scope, revision }),
  z.object({ op: z.literal('redeem'), scope, code: z.string().regex(/^[A-F0-9]{20}$/) }),
]);
export type FillCommand = z.infer<typeof FillCommand>;

type DraftForm = {
  id: string;
  recoveryId?: string;
  alreadySubmitted: boolean;
  questions: Array<{ id: string; config?: unknown }>;
};

function hash(value: string) {
  return createHash('sha256').update(value).digest('hex');
}

function stale(): never {
  // 409 means a completed submission in both existing clients.
  throw new PreconditionFailedException('草稿已有更新，請先確認最新版本。');
}

@Injectable()
export class FillDraftStore {
  readonly enabled = process.env.QW_CLOSED_BETA === '1' || process.env.QUANWEN_PREVIEW === '1' || process.env.USE_PG_MEM === 'true';

  constructor(
    @Inject(DB) private readonly db: AppDb,
    private readonly crypto: CryptoService,
  ) {}

  @Cron('17 * * * *')
  async expire() {
    if (!this.enabled) return;
    await this.db.execute(sql`DELETE FROM fill_drafts WHERE expires_at <= now()`);
    await this.db.execute(
      sql`UPDATE fill_drafts SET transfer=NULL, code_hash=NULL, code_until=NULL WHERE code_until <= now()`,
    );
  }

  // A second browser gets a sealed, survey-specific credential. It never sees
  // the first browser's anonymous token, which also identifies other surveys.
  guest(id: string, header: string) {
    if (!header.startsWith('qw1.')) return header;
    try {
      const result = JSON.parse(this.crypto.decrypt(header.slice(4)));
      if (result.kind === 'fill' && result.survey === id && this.validGuest(result.token))
        return result.token as string;
    } catch {
      /* Invalid or unrelated credentials are never treated as new visitors. */
    }
    throw new ForbiddenException('續答身分無效');
  }

  validGuest(token?: string) {
    return typeof token === 'string' && z.string().uuid().safeParse(token).success;
  }

  async list(input: ListInput, member?: string, visitor?: string) {
    if (!this.enabled) return [];
    const subject = member ?? (this.validGuest(visitor) ? 'public:' + visitor : null);
    const transfers = new Map<string, string>();
    if (!member) {
      for (const { id, token } of input.transfers) {
        try {
          // A transfer must never grant access to another survey.
          transfers.set(id, 'public:' + this.guest(id, token));
        } catch {
          /* A bad transfer must not hide unrelated drafts. */
        }
      }
    }
    if (!subject && !transfers.size) return [];
    return listUnfinished(this.db, this.crypto, subject, transfers, input.pending);
  }

  private async lock(tx: DbExecutor, id: string, owner: string) {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('fill:' || ${id}::text), hashtext(${owner}))`);
  }

  // Called inside the same transaction as the unique response insert. A
  // delayed autosave either commits first or observes a receipt, never both.
  // Same locks and revision semantics as finish(), for authenticated users only.
  async finishMembers(
    tx: DbExecutor,
    id: string,
    entries: { user: string; expected: SubmitResponseDto['draft'] }[],
  ) {
    if (!this.enabled || !entries.length) return;
    const owners = new Map(entries.map((e) => [hash(e.user), e]));
    const keys = JSON.stringify([...owners.keys()].sort());
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('fill:' || ${id}::text),hashtext(key))
      FROM jsonb_array_elements_text(${keys}::jsonb) AS t(key) ORDER BY key`);
    const { rows } = await tx.execute<{
      owner_hash: string;
      scope: string;
      revision: string;
      filled: boolean;
      live: boolean;
    }>(sql`
      DELETE FROM fill_drafts WHERE survey_id=${id} AND owner_hash IN
        (SELECT jsonb_array_elements_text(${keys}::jsonb))
      RETURNING owner_hash,scope,revision,payload IS NOT NULL AS filled,expires_at>now() AS live`);
    const removed = new Map(rows.map((row) => [row.owner_hash, row]));
    for (const [owner, entry] of owners) {
      const last = removed.get(owner);
      this.checkRevision(entry.expected, last);
      if (last) await clearDraftNotice(tx, entry.user, id);
    }
  }

  async finish(tx: DbExecutor, id: string, subject: string, expected: SubmitResponseDto['draft']) {
    if (!this.enabled) return;
    const owner = hash(subject);
    await this.lock(tx, id, owner);
    const {
      rows: [last],
    } = await tx.execute(sql`DELETE FROM fill_drafts
      WHERE survey_id=${id} AND owner_hash=${owner} RETURNING scope,revision,payload IS NOT NULL AS filled,expires_at > now() AS live`);
    this.checkRevision(expected, last);
    if (last && !subject.startsWith('public:')) await clearDraftNotice(tx, subject, id);
  }

  private checkRevision(expected: SubmitResponseDto['draft'], last?: Record<string, unknown>) {
    // Legacy clients must not erase a newer live draft by omitting the version.
    if (!expected && last?.live && last.filled) stale();
    if (expected) {
      const actual = last?.live && last.scope === expected.scope ? last.revision : null;
      if (expected.revision !== actual) stale();
    }
  }

  async run(form: DraftForm, subject: string, input: FillCommand) {
    const id = form.id;
    const guest = subject.startsWith('public:') ? subject.slice(7) : undefined;
    if (!this.enabled || (guest !== undefined && !this.validGuest(guest))) throw new ForbiddenException();
    if (form.alreadySubmitted) return { submitted: true };
    if (!form.recoveryId || input.scope !== form.recoveryId) stale();
    const owner = hash(subject);
    return this.db.transaction(async (tx) => {
      await this.lock(tx, id, owner);
      const respondent = guest
        ? sql`(SELECT id FROM users WHERE email=${'anon+' + hash(guest).slice(0, 24) + '@guest.quanwen.local'})`
        : sql`${subject}::uuid`;
      const {
        rows: [receipt],
      } = await tx.execute(sql`SELECT 1 FROM survey_responses
        WHERE survey_id=${id} AND respondent_id=${respondent} LIMIT 1`);
      if (receipt) return { submitted: true };
      const {
        rows: [row],
      } = await tx.execute(sql`SELECT revision,payload,updated_at,expires_at,reminded_until FROM fill_drafts
        WHERE survey_id=${id} AND owner_hash=${owner} AND scope=${input.scope} AND expires_at > now() FOR UPDATE`);
      const current = (row?.revision as string | undefined) ?? null;
      const previous = { revision: current, updatedAt: row?.updated_at, expiresAt: row?.expires_at };
      const allowed = new Set(
        form.questions
          .filter((q) => {
            const config = q.config as { encrypted?: boolean; omitFromDraft?: boolean } | undefined;
            return !config?.encrypted && !config?.omitFromDraft;
          })
          .flatMap((q) => [q.id, q.id + '-Comment']),
      );
      if (input.op === 'read') {
        const snapshot = row?.payload ? JSON.parse(this.crypto.decrypt(String(row.payload))) : null;
        // 舊版草稿也要依現在的欄位設定過濾，包含「其他」補充文字。
        if (snapshot?.answers) {
          for (const key of Object.keys(snapshot.answers)) {
            if (!allowed.has(key)) delete snapshot.answers[key];
          }
        }
        return { ...previous, snapshot };
      }
      if (input.op === 'save') {
        if (input.revision === current) return previous; // lost ACK
        if (input.base !== current) stale();
        const snap = input.snapshot;
        if (snap) {
          if (
            snap.progress &&
            (snap.progress.total > form.questions.length ||
              snap.progress.answered >
                form.questions.filter((q) => Object.prototype.hasOwnProperty.call(snap.answers, q.id)).length)
          ) {
            throw new BadRequestException('草稿進度與題目不符');
          }
          if (
            Object.keys(snap.answers).some((k) => !allowed.has(k)) ||
            Buffer.byteLength(JSON.stringify(snap)) > 64000
          ) {
            throw new BadRequestException('草稿包含無法暫存的題目或已超過大小限制');
          }
        }
        // Retain a revision without content after explicit discard, so a stale
        // tab cannot silently recreate the erased answers.
        const payload = snap ? this.crypto.encrypt(JSON.stringify(snap)) : null;
        if (!guest) {
          if (snap && !row?.payload) {
            await tx.execute(sql`INSERT INTO draft_reminder_settings(user_id,owner_hash)
              VALUES (${subject},${owner}) ON CONFLICT DO NOTHING`);
          }
          // Preserve a reminder on a fixed survey cutoff across autosaves.
          if (!row || !snap || row.reminded_until != null) {
            await clearDraftNotice(tx, subject, id, !!snap && !!row);
          }
        }
        const {
          rows: [saved],
        } = await tx.execute(sql`INSERT INTO fill_drafts
          (survey_id,owner_hash,scope,revision,payload,answered_count,visible_count,expires_at)
          VALUES (${id},${owner},${input.scope},${input.revision},${payload},
            ${snap?.progress?.answered ?? null},${snap?.progress?.total ?? null}, now()+interval '24 hours')
          ON CONFLICT (survey_id,owner_hash) DO UPDATE SET scope=excluded.scope, revision=excluded.revision,
            payload=excluded.payload, updated_at=now(), expires_at=excluded.expires_at,
            answered_count=excluded.answered_count, visible_count=excluded.visible_count,
            reminded_until=CASE WHEN excluded.payload IS NOT NULL AND fill_drafts.scope=excluded.scope
              THEN fill_drafts.reminded_until END,
            reminded_at=CASE WHEN excluded.payload IS NOT NULL AND fill_drafts.scope=excluded.scope
              THEN fill_drafts.reminded_at END,
            code_hash=NULL, transfer=NULL, code_until=NULL RETURNING updated_at,expires_at`);
        return { revision: input.revision, updatedAt: saved.updated_at, expiresAt: saved.expires_at };
      }
      if (!guest) throw new ForbiddenException();
      if (input.op === 'issue') {
        if (!row?.payload || current !== input.revision) stale();
        const code = randomBytes(10).toString('hex').toUpperCase();
        const transfer =
          'qw1.' + this.crypto.encrypt(JSON.stringify({ kind: 'fill', survey: id, token: guest }));
        await tx.execute(sql`UPDATE fill_drafts SET code_hash=${hash(code)}, transfer=${transfer},
          code_until=now()+interval '10 minutes' WHERE survey_id=${id} AND owner_hash=${owner}`);
        return { code };
      }
      if (row?.payload) throw new BadRequestException('此裝置還有草稿，請先確認或清除。');
      const {
        rows: [source],
      } = await tx.execute(sql`SELECT owner_hash,transfer FROM fill_drafts
        WHERE survey_id=${id} AND code_hash=${hash(input.code)} AND code_until > now()
          AND expires_at > now() AND payload IS NOT NULL FOR UPDATE`);
      if (!source) throw new BadRequestException('續答碼無效、已使用或已過期');
      await tx.execute(sql`UPDATE fill_drafts SET transfer=NULL, code_hash=NULL, code_until=NULL
        WHERE survey_id=${id} AND owner_hash=${source.owner_hash}`);
      return { token: source.transfer as string };
    });
  }
}

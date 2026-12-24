import { Inject, Injectable } from '@nestjs/common';
import { operations } from '../common/operations';
import { sql } from 'drizzle-orm';
import type { AppDb, DbExecutor } from './database.module';

// Only installed by the isolated preview initializers. No answers, credentials
// or model prompts are copied into the job ledger.
export const WORK_QUEUE_DDL = `
  CREATE TABLE IF NOT EXISTS recovery_jobs (
    kind text NOT NULL CHECK (kind IN ('reconcile', 'reward', 'audit')),
    ref text NOT NULL,
    state text NOT NULL DEFAULT 'ready' CHECK (state IN ('ready', 'running', 'done', 'manual')),
    due_at timestamptz NOT NULL DEFAULT now(),
    attempts int NOT NULL DEFAULT 0,
    lease uuid,
    reason text,
    requested_by uuid,
    updated_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY(kind, ref)
  );
  CREATE INDEX IF NOT EXISTS recovery_due ON recovery_jobs(kind, due_at)
    WHERE state IN ('ready','running');
`;

type Kind = 'reward' | 'reconcile' | 'audit';
export type Job = { kind: Kind; ref: string; attempts: number; lease: string; requested_by: string | null };

@Injectable()
export class WorkQueue {
  readonly enabled = process.env.QW_CLOSED_BETA === '1' || process.env.QUANWEN_PREVIEW === '1' || process.env.USE_PG_MEM === 'true';

  constructor(@Inject('DB') private readonly db: AppDb) {}

  async enqueue(tx: DbExecutor, kind: Kind, ref: string, delay = 0) {
    if (!this.enabled) return;
    await tx.execute(sql`INSERT INTO recovery_jobs (kind, ref, due_at)
      VALUES (${kind}, ${ref}, now() + ${delay} * interval '1 second')
      ON CONFLICT (kind, ref) DO UPDATE SET state='ready', due_at=excluded.due_at,
        reason=NULL, attempts=0, updated_at=now()
      WHERE recovery_jobs.kind='reward' AND recovery_jobs.reason='ineligible' AND recovery_jobs.state='done'`);
  }

  // Requeue expired leases in bounded batches even if another job of that
  // kind is currently busy. A replaced worker cannot finish a newer lease.
  async releaseExpired() {
    if (!this.enabled) return 0;
    const { rows } = await this.db.execute(sql`WITH stale AS (
      SELECT kind, ref FROM recovery_jobs WHERE state='running' AND due_at<=now()
      ORDER BY due_at,kind,ref LIMIT 50 FOR UPDATE SKIP LOCKED
    ), released AS (UPDATE recovery_jobs j SET state='ready', lease=NULL, reason='lease_expired', updated_at=now()
      FROM stale s WHERE j.kind=s.kind AND j.ref=s.ref RETURNING j.kind)
      SELECT (SELECT count(*)::int FROM released) AS reclaimed, EXISTS (
        SELECT 1 FROM recovery_jobs WHERE state IN ('running','ready')
          AND due_at < now() - interval '15 minutes'
      ) AS late`);
    operations.queue(rows[0]?.late === true);
    return Number(rows[0].reclaimed);
  }

  // No database transaction is held while a model or payment is running.
  // An expired lease can be reclaimed, but its former owner cannot acknowledge it.
  async claim(kind: Kind): Promise<Job | undefined> {
    if (!this.enabled) return;
    if (kind !== 'audit') return this.take(this.db, kind);
    // Bound AI concurrency across service replicas, including a rolling restart.
    return this.db.transaction(async tx => {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('qw.audit.claim'))`);
      const busy = await tx.execute(sql`SELECT 1 FROM recovery_jobs
        WHERE kind='audit' AND state='running' AND due_at > now() LIMIT 1`);
      if (busy.rows.length) return;
      return this.take(tx, kind);
    });
  }

  private async take(tx: DbExecutor, kind: Kind) {
    const result = await tx.execute<Job>(sql`
      WITH next_job AS (
        SELECT ref FROM recovery_jobs WHERE kind = ${kind}
          AND state IN ('ready', 'running') AND due_at <= now()
        ORDER BY due_at, ref LIMIT 1 FOR UPDATE SKIP LOCKED
      )
      UPDATE recovery_jobs j SET state = 'running', attempts = attempts + 1,
        lease = gen_random_uuid(), due_at = now() + interval '3 minutes', updated_at = now()
      FROM next_job n WHERE j.kind = ${kind} AND j.ref = n.ref
      RETURNING j.kind, j.ref, j.attempts, j.lease, j.requested_by`);
    return result.rows[0];
  }

  async finish(job: Job, reason: string, retrySeconds?: number, manual = false) {
    const state = manual ? 'manual' : retrySeconds != null ? 'ready' : 'done';
    await this.db.execute(sql`UPDATE recovery_jobs SET state = ${state}, lease = NULL,
      due_at = now() + ${retrySeconds ?? 0} * interval '1 second', updated_at = now(), reason = ${reason}
      WHERE kind = ${job.kind} AND ref = ${job.ref} AND lease = ${job.lease}::uuid`);
  }
}

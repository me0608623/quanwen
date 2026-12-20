import { expect, it, vi } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { eq, sql } from 'drizzle-orm';
import * as schema from '../db/schema';
import type { AppDb } from '../db';
import { PREVIEW_WALLET_DDL } from '../db/preview-wallet';
import { FULL_SCHEMA_DDL } from '../test-helpers/pglite-ddl';
import { WorkQueue, WORK_QUEUE_DDL } from '../db/work-queue';
import { SettlementService } from './settlement.service';
import { ReconciliationService } from './reconciliation.service';
import { WalletService } from './wallet.service';

it('reclaims interrupted jobs, retries funded rewards once and reconciles a consistent ledger daily', async () => {
  vi.stubEnv('USE_PG_MEM', 'true');
  const client = new PGlite();
  try {
    await client.exec(FULL_SCHEMA_DDL + PREVIEW_WALLET_DDL + WORK_QUEUE_DDL);
    const db = drizzle(client, { schema }) as unknown as AppDb;
    const [owner, member, other] = await db.insert(schema.users).values(
      (['surveyor', 'respondent', 'respondent', 'admin'] as const).map((role, i) => ({
        role, displayName: role, email: i + role + '@test.local',
      }))).returning();
    const [survey] = await db.insert(schema.surveys).values({
      title: '自動補發', surveyorId: owner.id, status: 'published', targetCount: 3, rewardPoints: 50,
    }).returning();
    const [response, historical] = await db.insert(schema.surveyResponses).values(
      [member, other].map(user => ({ surveyId: survey.id, respondentId: user.id, submittedAt: new Date(),
        status: 'submitted' as const, qualityScore: 91, qualityBreakdown: { status: 'passed' } }))).returning();
    const create = vi.fn().mockResolvedValue(undefined);
    const wallet = new WalletService(db, { create } as never, {} as never, {} as never, {} as never,
      { getPlatformFeeRate: () => 0.1 } as never);
    const recon = new ReconciliationService(db, { create } as never);
    const queue = new WorkQueue(db);
    const workers = [queue, new WorkQueue(db)].map(q => new SettlementService(db, q, wallet, recon));
    await queue.enqueue(db, 'reward', response.id);
    const abandoned = (await queue.claim('reward'))!;
    expect(abandoned).toBeDefined();
    expect(await queue.claim('reward')).toBeUndefined();
    const expire = () => db.execute(sql`UPDATE recovery_jobs SET due_at=now()-interval '1 second' WHERE kind='reward'`);
    await expire();
    await Promise.all(workers.map(w => w.tick()));
    await queue.finish(abandoned, 'stale');
    expect(await workers[0].latest()).toMatchObject({ last: { reason: 'balanced' }, waiting: 1, manual: 1 });
    expect((await recon.runDaily(false)).circulation).toMatchObject({ pending: 100, pendingCount: 2 });
    await wallet.mockDeposit(owner.id, 200);
    await expire();
    await Promise.all(workers.map(w => w.tick()));
    expect(await workers[0].latest()).toMatchObject({ recovered: 1, waiting: 0, manual: 1 });
    expect((await wallet.getWallet(member.id))?.cashBalance).toBe(50);
    expect((await wallet.getWallet(owner.id))?.cashBalance).toBe(145);
    expect(await db.select().from(schema.transactions)
      .where(eq(schema.transactions.relatedResponseId, historical.id))).toHaveLength(0);
    const report = await recon.runDaily(false);
    expect(report.invariants.filter(i => !i.pass)).toEqual([]);
    expect(report.budgets[0]).toMatchObject({ paid: 50, pending: 50, locked: 0 });
    expect(report.circulation).toMatchObject({ issued: 200, paid: 50, pending: 50 });
    const rows = await db.select().from(schema.transactions)
      .where(eq(schema.transactions.relatedResponseId, response.id));
    expect(rows).toHaveLength(3);
    expect(rows.every(t => t.status === 'success' && (t.metadata as { recoveredBy?: string } | null)?.recoveredBy === 'scheduler')).toBe(true);
    await db.execute(sql`UPDATE wallets SET cash_balance = cash_balance + 1 WHERE user_id=${owner.id}`);
    await db.execute(sql`DELETE FROM recovery_jobs WHERE kind='reconcile'`);
    create.mockClear();
    await Promise.all(workers.map(w => w.tick()));
    await workers[0].tick();
    expect(await workers[0].latest()).toMatchObject({ last: { reason: 'mismatch' } });
    expect(create).toHaveBeenCalledOnce();
  } finally { vi.unstubAllEnvs(); await client.close(); }
});

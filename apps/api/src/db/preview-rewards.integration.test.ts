import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { expect, it, vi } from 'vitest';
import { AdminService } from '../admin/admin.service';
import { WalletService } from '../wallet/wallet.service';
import { SettlementService } from '../wallet/settlement.service';
import { ReconciliationService } from '../wallet/reconciliation.service';
import { seedPreview, type AppDb } from './database.module';
import { PREVIEW_REWARDS_DDL } from './preview-rewards';
import { WorkQueue, WORK_QUEUE_DDL } from './work-queue';
import * as schema from './schema';

it('relinks one verified seed credit and freezes six unsupported claims without paying or resetting the queue', async () => {
  const client = new PGlite();
  vi.stubEnv('USE_PG_MEM', 'true');
  try {
    await seedPreview(client, '000');
    await client.exec(WORK_QUEUE_DDL);
    const db = drizzle(client, { schema }) as unknown as AppDb;
    const jobs = new WorkQueue(db);
    const create = vi.fn().mockResolvedValue(undefined);
    const wallet = new WalletService(db, { create } as never, {} as never, {} as never, {} as never,
      { getPlatformFeeRate: () => 0.1 } as never, jobs);
    const admin = new AdminService(db, {} as never, wallet, {} as never, {} as never, undefined, jobs);
    const recon = new ReconciliationService(db, { create } as never);
    const worker = new SettlementService(db, jobs, wallet, recon);
    const id = (n: string) => 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaa' + n;
    const adminId = '33333333-3333-3333-3333-333333333333';
    const surveyorId = '22222222-2222-2222-2222-222222222222';
    const delivery = '33333333-3333-4333-8333-333333333301';
    const prior = await recon.runDaily(false);
    expect(prior.circulation).toMatchObject({ pending: 230, pendingCount: 7, paid: 160 });
    await jobs.enqueue(db, 'reward', id('03'));
    const stale = (await jobs.claim('reward'))!;
    await jobs.enqueue(db, 'audit', id('02'), 120);
    const audit = async () => (await client.query("SELECT * FROM recovery_jobs WHERE kind='audit'")).rows;
    const before = await audit();
    const checks = () => admin.getLegacyChecks();
    // A corrupted ledger must never cause the obvious-looking transaction to match.
    await client.exec('BEGIN');
    await client.exec("UPDATE journal_entries SET credit_amount=29 WHERE transaction_id='55555555-5555-5555-5555-555555555501' AND credit_amount=30");
    await client.exec(PREVIEW_REWARDS_DDL);
    expect((await checks())[0]).toMatchObject({ evidence: 'conflict', receipt: null });
    await client.exec('ROLLBACK');
    await client.exec(PREVIEW_REWARDS_DDL);
    await client.exec(PREVIEW_REWARDS_DDL);
    expect(await audit()).toEqual(before);
    const history = await checks();
    expect(history).toHaveLength(7);
    expect(history[0]).toMatchObject({ reference: 'aaaaaa01', evidence: 'linked', receipt: '55555501', amount: 30 });
    expect(history[1]).toMatchObject({ reference: 'aaaaaa03', evidence: 'payee_mismatch', receipt: null, amount: 50 });
    expect(history.slice(2).filter(r => r.evidence === 'missing' && r.amount === 30)).toHaveLength(5);
    const held = await admin.getRewardBacklog();
    expect(held).toHaveLength(6);
    const reviewer = '00000000-0000-0000-0000-000000000099';
    const investigate = { step: 1, evidence: 'payee_mismatch', amount: 50 } as const;
    await expect(admin.recordHold(id('01'),reviewer,investigate)).rejects.toThrow('核對資料');
    await expect(admin.recordHold(id('03'),reviewer,{...investigate,step:2})).rejects.toThrow('核對進度');
    const attempts = await Promise.allSettled([1,2].map(()=>admin.recordHold(id('03'),reviewer,investigate)));
    expect(attempts.filter(a=>a.status==='fulfilled')).toHaveLength(1);
    await admin.recordHold(id('03'),reviewer,{...investigate,step:2});
    await client.exec(PREVIEW_REWARDS_DDL);
    expect((await admin.getRewardBacklog()).find(r=>r.id===id('03'))?.review?.step).toBe(2);
    expect(await checks()).toEqual(history);
    for (const item of held) await expect(admin.retryReward(item.id, adminId)).rejects.toThrow('暫停補發');
    await expect(admin.retryReward(id('01'), adminId)).resolves.toMatchObject({ message: expect.stringContaining('未重複') });
    await expect(wallet.issueReward({ surveyorId, respondentId: '99999999-9999-9999-9999-999999999903',
      surveyId: delivery, responseId: id('11'), rewardAmount: 30, automated: true })).rejects.toThrow('暫停補發');
    await jobs.finish(stale, 'stale');
    await jobs.enqueue(db, 'reward', id('12'));
    await worker.tick();
    expect(await worker.latest()).toMatchObject({ manual: 6, recovered: 0, waiting: 0 });
    const after = await recon.runDaily(false);
    expect(after.invariants.every(i => i.pass)).toBe(true);
    expect(after.totals).toEqual(prior.totals);
    expect(after.circulation).toEqual({ ...prior.circulation, pending: 200, pendingCount: 6 });
    expect((await client.query("SELECT count(*)::int AS n FROM transactions")).rows).toEqual([{ n: 8 }]);
    expect((await client.query("SELECT count(*)::int AS n FROM journal_entries")).rows).toEqual([{ n: 12 }]);
    expect(create).not.toHaveBeenCalled();
  } finally {
    vi.unstubAllEnvs();
    await client.close();
  }
}, 90000);

import { expect, it } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { eq } from 'drizzle-orm';
import * as schema from '../db/schema';
import type { AppDb } from '../db';
import { PREVIEW_WALLET_DDL } from '../db/preview-wallet';
import { FULL_SCHEMA_DDL } from '../test-helpers/pglite-ddl';
import { WalletService } from '../wallet/wallet.service';
import { AdminService } from './admin.service';

it('recovers one eligible payout, preserves the original fee and never spends another survey’s reserve', async () => {
  const client = new PGlite();
  try {
    await client.exec(FULL_SCHEMA_DDL + PREVIEW_WALLET_DDL);
    const db = drizzle(client, { schema });
    const [owner, respondent, admin] = await db.insert(schema.users).values(
      (['surveyor', 'respondent', 'admin'] as const).map(role => ({ role, displayName: role, email: role + '@test.local' })),
    ).returning();
    const [first, second] = await db.insert(schema.surveys).values(
      ['預算已鎖定', '未入帳'].map(title => ({
        title, surveyorId: owner.id, targetCount: 1, rewardPoints: 100, status: 'published' as const,
      })),
    ).returning();
    const [entry] = await db.insert(schema.surveyResponses).values({
      surveyId: second.id, respondentId: respondent.id, status: 'submitted', submittedAt: new Date(Date.now() - 180000),
    }).returning();
    let rate = 0.1;
    const wallet = new WalletService(db as unknown as AppDb, { create: async () => undefined } as never,
      {} as never, {} as never, {} as never, { getPlatformFeeRate: () => rate } as never);
    const service = new AdminService(db as unknown as AppDb, {} as never, wallet, {} as never, {} as never);
    await db.insert(schema.wallets).values({ userId: owner.id, cashBalance: 110 });
    await db.update(schema.wallets).set({ cashBalance: 330 }).where(eq(schema.wallets.userId, owner.id));
    await Promise.all([wallet.lockSurveyBudget(owner.id, first.id), wallet.lockSurveyBudget(owner.id, first.id)]);
    expect(await wallet.getWallet(owner.id)).toMatchObject({ cashBalance: 220, lockedCash: 110 });
    await db.update(schema.wallets).set({ cashBalance: 0 }).where(eq(schema.wallets.userId, owner.id));
    await expect(wallet.issueReward({ surveyorId: owner.id, respondentId: owner.id, surveyId: first.id,
      responseId: entry.id, rewardAmount: 100 })).rejects.toThrow('自己的獎勵');
    expect(await service.getRewardBacklog()).toHaveLength(0);
    expect(await service.getSuspiciousResponses()).toMatchObject([{ id: entry.id, stalled: true }]);
    await expect(service.retryReward(entry.id, admin.id)).rejects.toThrow('符合補發條件');
    const claim = { surveyorId: owner.id, respondentId: respondent.id, surveyId: second.id,
      responseId: entry.id, rewardAmount: 100 };
    await expect(wallet.issueReward(claim)).rejects.toThrow('尚未通過審核');
    await db.update(schema.surveyResponses).set({ qualityScore: 95, qualityBreakdown: { status: 'passed' } })
      .where(eq(schema.surveyResponses.id, entry.id));
    // 舊版互惠問卷即使殘留獎勵金額，也不能出現在補發清單或直接領獎。
    await db.update(schema.surveys).set({ type: 'mutual' }).where(eq(schema.surveys.id, second.id));
    expect(await service.getRewardBacklog()).toHaveLength(0);
    await expect(service.retryReward(entry.id, admin.id)).rejects.toThrow('符合補發條件');
    await expect(wallet.issueReward(claim)).rejects.toThrow();
    await db.update(schema.surveys).set({ type: 'standard' }).where(eq(schema.surveys.id, second.id));
    for (const mismatch of [{ rewardAmount: 101 }, { respondentId: admin.id }, { surveyId: first.id }]) {
      await expect(wallet.issueReward({ ...claim, ...mismatch })).rejects.toThrow('獎勵資格');
    }
    expect(await service.getRewardBacklog()).toMatchObject([{ status: null, amount: 100 }]);
    await expect(service.retryReward(entry.id, admin.id)).rejects.toThrow('尚未入帳');
    expect(await service.getRewardBacklog()).toMatchObject([{ status: 'pending' }]);
    const entries = () => db.select().from(schema.transactions).where(eq(schema.transactions.relatedResponseId, entry.id));
    const ids = (await entries()).map(row => row.id).sort();
    expect(ids).toHaveLength(3);
    expect(await wallet.getWallet(owner.id)).toMatchObject({ cashBalance: 0, lockedCash: 110 });
    rate = 0.2;
    await db.update(schema.wallets).set({ cashBalance: 110 }).where(eq(schema.wallets.userId, owner.id));
    await Promise.all([service.retryReward(entry.id, admin.id), service.retryReward(entry.id, admin.id)]);
    const paid = await entries();
    expect(paid.map(row => row.id).sort()).toEqual(ids);
    expect(paid.every(row => row.status === 'success' && row.approvedBy === admin.id)).toBe(true);
    expect(await service.getRewardBacklog()).toHaveLength(0);
    expect(await wallet.getWallet(respondent.id)).toMatchObject({ cashBalance: 100 });
    expect(await wallet.getWallet(owner.id)).toMatchObject({ cashBalance: 0, lockedCash: 110 });
    await expect(service.rejectResponse(entry.id)).rejects.toThrow('已入帳');
    await wallet.unlockSurveyBudget(owner.id, second.id, 0);
    expect((await wallet.getWallet(owner.id))?.lockedCash).toBe(110);
    // An old close attempt must not refund an active survey.
    await wallet.unlockSurveyBudget(owner.id, first.id, 0);
    expect((await wallet.getWallet(owner.id))?.lockedCash).toBe(110);
    await db.update(schema.surveys).set({ status: 'closed' }).where(eq(schema.surveys.id, first.id));
    await wallet.unlockSurveyBudget(owner.id, first.id, 0);
    await wallet.unlockSurveyBudget(owner.id, first.id, 0);
    expect(await wallet.getWallet(owner.id)).toMatchObject({ cashBalance: 110, lockedCash: 0 });
    rate = 0;
    const [zeroFee] = await db.insert(schema.surveyResponses).values({
      surveyId: first.id, respondentId: respondent.id, status: 'submitted', submittedAt: new Date(),
      qualityBreakdown: { manuallyApproved: true },
    }).returning();
    await service.retryReward(zeroFee.id, admin.id);
    expect((await wallet.getWallet(owner.id))?.cashBalance).toBe(10);
    expect((await wallet.getWallet(respondent.id))?.cashBalance).toBe(200);
    // A guest consumes a sample slot but cannot claim a wallet payout.
    // While the survey is open, keep the unfilled member slot reserved.
    rate = 0.1;
    const [third] = await db.insert(schema.surveys).values({
      title: '訪客與會員', surveyorId: owner.id, targetCount: 2, completedCount: 1,
      rewardPoints: 100, status: 'published',
    }).returning();
    const [guest] = await db.insert(schema.users).values({
      role: 'respondent', email: 'anon+0123456789abcdef01234567@guest.quanwen.local', displayName: '訪客',
    }).returning();
    const [guestResponse] = await db.insert(schema.surveyResponses).values({
      surveyId: third.id, respondentId: guest.id, status: 'submitted', submittedAt: new Date(),
      qualityBreakdown: { manuallyApproved: true },
    }).returning();
    await db.update(schema.wallets).set({ cashBalance: 220 }).where(eq(schema.wallets.userId, owner.id));
    await wallet.lockSurveyBudget(owner.id, third.id);
    await Promise.all([wallet.unlockSurveyBudget(owner.id, third.id), wallet.unlockSurveyBudget(owner.id, third.id)]);
    expect(await wallet.getWallet(owner.id)).toMatchObject({ cashBalance: 110, lockedCash: 110 });
    expect(await service.getRewardBacklog()).toHaveLength(0);
    await expect(service.retryReward(guestResponse.id, admin.id)).rejects.toThrow('符合補發條件');
    await db.update(schema.surveys).set({ status: 'closed' }).where(eq(schema.surveys.id, third.id));
    await wallet.unlockSurveyBudget(owner.id, third.id, 1);
    expect(await wallet.getWallet(owner.id)).toMatchObject({ cashBalance: 220, lockedCash: 0 });
    const ledger = await db.select().from(schema.journalEntries);
    expect(ledger.reduce((n, row) => n + row.creditAmount - row.debitAmount, 0)).toBe(0);
  } finally { await client.close(); }
});

import { AdminService } from '../admin/admin.service';
import { it, expect, vi } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { eq } from 'drizzle-orm';
import * as schema from '../db/schema';
import type { AppDb } from '../db';
import { PREVIEW_WALLET_DDL } from '../db/preview-wallet';
import { FULL_SCHEMA_DDL } from '../test-helpers/pglite-ddl';
import { WalletService } from './wallet.service';
import { ReconciliationService } from './reconciliation.service';
import { SurveysService } from '../surveys/surveys.service';
import { SurveySchedulerService } from '../surveys/survey-scheduler.service';

it('requires full funding, closes by tier deadline and settles each confirmed award exactly once', async () => {
  const pg = new PGlite();
  try {
    await pg.exec(FULL_SCHEMA_DDL + PREVIEW_WALLET_DDL);
    const db = drizzle(pg, { schema }) as unknown as AppDb;
    const messages = { create: vi.fn(async () => {}), sendSurveyAutoCloseNotification: vi.fn(async () => {}) } as never;
    const wallet = new WalletService(db, messages, {} as never, {} as never, {} as never, { getPlatformFeeRate: () => 0.1 } as never);
    const surveys = new SurveysService(db, {} as never, {} as never, wallet, messages);
    const scheduler = new SurveySchedulerService(db, messages, wallet, surveys);
    const [owner, member] = await db.insert(schema.users).values((['surveyor','respondent'] as const)
      .map(role => ({ role, displayName: role, email: role + '@demo.invalid' }))).returning();
    await wallet.mockDeposit(owner.id, 153);
    const [survey] = await db.insert(schema.surveys).values({
      surveyorId: owner.id, title: '限時', aiReviewEnabled: false, rewardPoints: 70, targetCount: 2, deadlineTier: 'critical',
    }).returning();
    const id = survey.id;
    await db.insert(schema.surveyQuestions).values({ surveyId: id, title: '問題', type: 'rating', sortOrder: 0 });
    await expect(surveys.publish(id, owner.id)).rejects.toThrow('問幣不足');
    const read = async () => (await db.select().from(schema.surveys).where(eq(schema.surveys.id, id)))[0];
    expect((await read()).status).toBe('draft');
    const admin = new AdminService(db, messages, wallet, {} as never, {} as never);
    await expect(admin.approveSurvey(id)).rejects.toThrow('待審');
    await db.update(schema.surveys).set({status:'pending_review'}).where(eq(schema.surveys.id,id));
    await expect(admin.approveSurvey(id)).rejects.toThrow('問幣不足');
    expect((await read()).status).toBe('pending_review');
    await admin.rejectSurvey(id,'修改後重送');
    expect((await read()).status).toBe('rejected');
    await wallet.mockDeposit(owner.id, 1);
    await surveys.publish(id, owner.id);
    await expect(admin.rejectSurvey(id,'重複審核')).rejects.toThrow('待審');
    const live = await read();
    expect(live.expiresAt!.getTime() - live.publishedAt!.getTime()).toBe(86400000);
    expect(await wallet.getWallet(owner.id)).toMatchObject({ cashBalance: 0, lockedCash: 154 });
    const [response] = await db.insert(schema.surveyResponses).values({
      surveyId: id, respondentId: member.id, submittedAt: new Date(), status: 'submitted',
      qualityScore: 91, qualityBreakdown: { status: 'passed' },
    }).returning();
    await wallet.issueReward({ surveyId: id, responseId: response.id, respondentId: member.id, surveyorId: owner.id, rewardAmount: 70 });
    await db.update(schema.surveys).set({ completedCount: 1, expiresAt: new Date(Date.now() - 1000) }).where(eq(schema.surveys.id,id));
    await scheduler.autoCloseSurveysByTime();
    expect((await read()).status).toBe('closed');
    await Promise.all([wallet.reconcileClosedBudgets(), wallet.unlockSurveyBudget(owner.id, id, 1)]);
    expect(await wallet.getWallet(owner.id)).toMatchObject({ cashBalance: 154, lockedCash: 0 });
    expect((await wallet.getWallet(member.id))?.cashBalance).toBe(70);
    const report = await new ReconciliationService(db, messages).runDaily(false);
    expect(report.circulation.refunded).toBe(154);
    expect(report.invariants.filter(x => !x.pass)).toEqual([]);
  } finally { await pg.close(); }
}, 90000);

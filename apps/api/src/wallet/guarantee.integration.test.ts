import { LIFECYCLE_DDL } from '../db/preview-lifecycle';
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
    await pg.exec(FULL_SCHEMA_DDL + PREVIEW_WALLET_DDL + LIFECYCLE_DDL);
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
    expect((await wallet.checkSurveyBudget(owner.id,id)).guarantee).toMatchObject({allowed:false,maxTarget:0});
    await expect(surveys.publish(id,owner.id)).rejects.toThrow('受眾不足');
    expect((await read()).status).toBe('rejected');
    const candidates = await db.insert(schema.users).values([1,2,3,4].map(i=>({
      role:'respondent' as const,email:'valid'+i+'@demo.invalid',displayName:'candidate',emailVerified:true,
    }))).returning();
    await db.insert(schema.respondentProfiles).values(candidates.map(u=>({userId:u.id,region:'台北市'})));
    await db.update(schema.surveys).set({audienceCriteria:{region:['台中市']}}).where(eq(schema.surveys.id,id));
    await expect(surveys.publish(id,owner.id)).rejects.toThrow('受眾不足');
    await db.update(schema.surveys).set({targetCount:100,audienceCriteria:{region:['台北市']}}).where(eq(schema.surveys.id,id));
    expect((await wallet.checkSurveyBudget(owner.id,id)).guarantee?.reason).toContain('5,000');
    await db.update(schema.surveys).set({targetCount:2}).where(eq(schema.surveys.id,id));
    expect((await wallet.checkSurveyBudget(owner.id,id)).guarantee).toMatchObject({allowed:true,maxTarget:2});
    await surveys.publish(id, owner.id);
    await expect(surveys.update(id,owner.id,{audienceCriteria:{region:['台中市']}} as never)).rejects.toThrow('鎖定受眾');
    await expect(admin.rejectSurvey(id,'重複審核')).rejects.toThrow('待審');
    const live = await read();
    expect(live.expiresAt!.getTime() - live.publishedAt!.getTime()).toBe(86400000);
    expect(await wallet.getWallet(owner.id)).toMatchObject({ cashBalance: 0, lockedCash: 154 });
    const [response] = await db.insert(schema.surveyResponses).values({
      surveyId: id, respondentId: member.id, submittedAt: new Date(), status: 'submitted',
      qualityScore: 91, qualityBreakdown: { status: 'passed' },
    }).returning();
    await db.update(schema.surveys).set({ status:'closed', completedCount:1 }).where(eq(schema.surveys.id,id));
    await pg.exec("UPDATE wallets SET locked_cash=100 WHERE locked_cash=154");
    await expect(wallet.unlockSurveyBudget(owner.id,id,0)).rejects.toThrow('暫停退款');
    expect((await wallet.getWallet(owner.id))?.cashBalance).toBe(0);
    await pg.exec("UPDATE wallets SET locked_cash=154 WHERE locked_cash=100");
    await wallet.unlockSurveyBudget(owner.id,id,0);
    expect(await wallet.getWallet(owner.id)).toMatchObject({ lockedCash:77, cashBalance:77 });
    await db.update(schema.surveys).set({ status:'published' }).where(eq(schema.surveys.id,id));
    await wallet.issueReward({ surveyId: id, responseId: response.id, respondentId: member.id, surveyorId: owner.id, rewardAmount: 70 });
    await db.update(schema.surveys).set({ completedCount: 1, expiresAt: new Date(Date.now() - 1000) }).where(eq(schema.surveys.id,id));
    await pg.exec(`UPDATE transactions SET user_id='${owner.id}' WHERE type='reward_in'`);
    await scheduler.autoCloseSurveysByTime();
    await expect(wallet.unlockSurveyBudget(owner.id,id,0)).rejects.toThrow('暫停退款');
    expect((await wallet.getWallet(owner.id))?.cashBalance).toBe(77);
    await pg.exec(`UPDATE transactions SET user_id='${member.id}' WHERE type='reward_in'`);
    expect((await read()).status).toBe('closed');
    await Promise.all([wallet.reconcileClosedBudgets(), wallet.unlockSurveyBudget(owner.id, id, 1)]);
    expect(await wallet.getWallet(owner.id)).toMatchObject({ cashBalance: 154, lockedCash: 0 });
    expect((await surveys.lifecycle(id, owner.id)).summary).toEqual({ charged: 77, refunded: 154, settled: true });
    expect((await wallet.getWallet(member.id))?.cashBalance).toBe(70);
    const report = await new ReconciliationService(db, messages).runDaily(false);
    expect(report.circulation.refunded).toBe(154);
    expect(report.invariants.filter(x => !x.pass)).toEqual([]);

    // Three simultaneous applications would exceed the rolling allowance. Only two can commit.
    await wallet.mockDeposit(owner.id,15000);
    const group = await db.insert(schema.users).values(Array.from({length:10},(_,i)=>({
      role:'respondent' as const,email:'high'+i+'@demo.invalid',displayName:'top',emailVerified:true,
    }))).returning();
    await db.insert(schema.respondentProfiles).values(group.map(u=>({userId:u.id,reputationScore:95})));
    const requests = await db.insert(schema.surveys).values([1,2,3].map(i=>({
      surveyorId:owner.id,title:'額度'+i,aiReviewEnabled:false,rewardPoints:750,targetCount:5,
      deadlineTier:'critical' as const,
    }))).returning();
    await db.insert(schema.surveyQuestions).values(requests.map(r=>({
      surveyId:r.id,title:'題目',type:'rating' as const,sortOrder:0,
    })));
    const attempts=await Promise.allSettled(requests.map(r=>surveys.publish(r.id,owner.id)));
    expect(attempts.filter(a=>a.status==='fulfilled')).toHaveLength(2);
    expect(String(attempts.find(a=>a.status==='rejected')?.reason)).toContain('10,000');
    expect(await wallet.getWallet(owner.id)).toMatchObject({lockedCash:8250,cashBalance:6904});
    await db.insert(schema.transactions).values({
      userId:member.id,type:'reward_out',status:'pending',amount:41750,
      metadata:{event:'survey_budget_lock',policy:'full-v1'},
    });
    const [small]=await db.insert(schema.surveys).values({
      surveyorId:owner.id,title:'平台額度',rewardPoints:12,targetCount:1,deadlineTier:'critical',
    }).returning();
    expect((await wallet.checkSurveyBudget(owner.id,small.id)).guarantee?.reason).toContain('平台超急');
    expect((await wallet.getWallet(member.id))?.cashBalance).toBe(70);
  } finally { await pg.close(); }
}, 90000);

import { SurveyLotteryService } from '../surveys/survey-lottery.service';
import { COMMERCE_DDL } from '../db/preview-commerce';
import { createHmac } from 'node:crypto';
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

it('locks the entire pool, waits for reviews, publishes anonymous proof and reconciles once', async () => {
  const pg = new PGlite();
  try {
    await pg.exec(FULL_SCHEMA_DDL + PREVIEW_WALLET_DDL + COMMERCE_DDL);
    const db = drizzle(pg, { schema }) as unknown as AppDb;
    const messages = {
      create: vi.fn(async () => {}),
      sendSurveyAutoCloseNotification: vi.fn(async () => {}),
    } as never;
    const wallet = new WalletService(
      db,
      messages,
      {} as never,
      {} as never,
      {} as never,
      { getPlatformFeeRate: () => 0.1 } as never,
    );
    const surveys = new SurveysService(db, {} as never, {} as never, wallet, messages);

    await pg.exec('CREATE TABLE response_appeals(response_id uuid, status text)');
    const lottery = new SurveyLotteryService(db, messages);
    const [owner, member, other] = await db
      .insert(schema.users)
      .values(
        (['surveyor', 'respondent', 'respondent'] as const).map((role, i) => ({
          role,
          displayName: role,
          email: role + i + '@demo.invalid',
        })),
      )
      .returning();
    const draft = async (slots: number) => {
      const [{ id }] = await db
        .insert(schema.surveys)
        .values({
          surveyorId: owner.id,
          title: '獎池',
          aiReviewEnabled: false,
          rewardPoints: 0,
          targetCount: 2,
          rewardMode: 'lottery',
          lotteryCoinAmount: 40,
          lotteryPrize: '40 問幣',
          lotteryDrawMode: 'when_full',
          lotteryWinnerCount: slots,
          lotteryTermsAcceptedAt: new Date(),
        })
        .returning();
      await db
        .insert(schema.surveyQuestions)
        .values({ surveyId: id, title: '問題', type: 'rating', sortOrder: 0 });
      return id;
    };
    const close = async (id: string, count: number) => {
      await db
        .update(schema.surveys)
        .set({ completedCount: count, status: 'closed', expiresAt: new Date(0) })
        .where(eq(schema.surveys.id, id));
    };
    const id = await draft(1);
    await expect(surveys.publish(id, owner.id)).rejects.toThrow('問幣不足');
    await wallet.mockDeposit(owner.id, 160);
    await surveys.publish(id, owner.id);
    expect(await wallet.getWallet(owner.id)).toMatchObject({ cashBalance: 120, lockedCash: 40 });
    await expect(surveys.pauseSurvey(id,owner.id)).rejects.toThrow('中途暫停');
    await expect(surveys.closeSurvey(id,owner.id)).rejects.toThrow('提前結案');
    const sealed = await lottery.proof(id);
    expect(sealed).toMatchObject({ seed: null, entries: [], paid: null, total: 40 });
    const eligible = (surveyId: string, respondentId: string) => ({
      surveyId,
      respondentId,
      submittedAt: new Date(),
      status: 'submitted' as const,
      qualityScore: 91,
      qualityBreakdown: { status: 'passed' },
    });
    await db
      .insert(schema.surveyResponses)
      .values([eligible(id, member.id), { ...eligible(id, other.id), qualityScore: null }]);
    await close(id, 2);
    await expect(lottery.draw(id)).rejects.toThrow('審核');
    await db
      .update(schema.surveyResponses)
      .set({ qualityScore: 90 })
      .where(eq(schema.surveyResponses.respondentId, other.id));
    await pg.exec("INSERT INTO response_appeals SELECT id,'pending' FROM survey_responses LIMIT 1");
    await expect(lottery.draw(id)).rejects.toThrow('申訴待審');
    expect((await lottery.proof(id)).seed).toBeNull();
    await pg.exec("UPDATE response_appeals SET status='approved'");
    await Promise.all([lottery.drawDueLotteries(), lottery.drawDueLotteries()]);
    const proof = await lottery.proof(id);
    expect(proof).toMatchObject({ commitment: sealed.commitment, paid: 40, refunded: 0 });
    expect(proof.entries).toHaveLength(2);
    expect(JSON.stringify(proof)).not.toContain(member.id);
    const rank = (t: string) => createHmac('sha256', proof.seed!).update(t).digest('hex');
    expect(
      [...proof.entries].sort((a, b) => rank(a.ticket).localeCompare(rank(b.ticket))).map((x) => x.winner),
    ).toEqual([true, false]);
    expect((await lottery.getSummary(id, owner.id)).drawAuditVerified).toBe(true);
    expect((await lottery.getMyLotteryResults(member.id))[0].ticket).toHaveLength(64);
    for (const n of [1, 0]) {
      const partial = await draft(2);
      await surveys.publish(partial, owner.id);
      if (n) await db.insert(schema.surveyResponses).values(eligible(partial, member.id));
      await close(partial, n);
      await lottery.drawDueLotteries();
      expect(await lottery.proof(partial)).toMatchObject({ paid: 40 * n, refunded: 80 - 40 * n });
    }
    await lottery.drawDueLotteries();
    expect(await wallet.getWallet(owner.id)).toMatchObject({ cashBalance: 80, lockedCash: 0 });
    expect(
      ((await wallet.getWallet(member.id))?.cashBalance ?? 0) +
        ((await wallet.getWallet(other.id))?.cashBalance ?? 0),
    ).toBe(80);
    expect(
      (await new ReconciliationService(db, messages).runDaily(false)).invariants.filter((x) => !x.pass),
    ).toEqual([]);
  } finally {
    await pg.close();
  }
}, 90000);

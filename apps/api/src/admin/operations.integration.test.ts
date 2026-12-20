import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { sql } from 'drizzle-orm';
import { it, expect, beforeAll, afterAll } from 'vitest';
import { FULL_SCHEMA_DDL } from '../test-helpers/pglite-ddl';
import { PREVIEW_WALLET_DDL } from '../db/preview-wallet';
import { COMMERCE_DDL } from '../db/preview-commerce';
import { GROWTH_DDL } from '../db/preview-growth';
import * as schema from '../db/schema';
import type { AppDb } from '../db';
import { operations } from './operations';

const pg = new PGlite();
const db = drizzle(pg, { schema }) as unknown as AppDb;
const now = new Date('2026-10-08T16:45:00Z');
const before = new Date('2026-10-08T15:59:59Z');
const start = new Date('2026-10-08T16:00:00Z');
let owner: string, user: string, survey: string;

beforeAll(async () => {
  await pg.exec(FULL_SCHEMA_DDL + PREVIEW_WALLET_DDL + COMMERCE_DDL + GROWTH_DDL);
  const users = await db
    .insert(schema.users)
    .values(
      (['surveyor', 'respondent', 'respondent', 'admin'] as const).map((role, i) => ({
        role,
        displayName: 'qa',
        email: i + '@example.invalid',
        createdAt: i === 0 ? before : start,
      })),
    )
    .returning();
  owner = users[0].id;
  user = users[1].id;
  const [form] = await db
    .insert(schema.surveys)
    .values({
      surveyorId: owner,
      status: 'published',
      title: '回收',
      targetCount: 100,
      publishedAt: start,
      expiresAt: new Date(+start + 3600000),
    })
    .returning();
  survey = form.id;
  const [response] = await db
    .insert(schema.surveyResponses)
    .values([
      {
        surveyId: survey,
        respondentId: user,
        status: 'submitted',
        submittedAt: now,
        qualityScore: 90,
        qualityBreakdown: { status: 'passed' },
      },
      { surveyId: survey, respondentId: users[2].id, status: 'pending_review', submittedAt: now },
    ])
    .returning();
  await db.execute(sql`INSERT INTO referrals(inviter,invitee,device_key,created_at,paid_at,response_id,amount)
 VALUES(${users[2].id},${user},'qa',${start.toISOString()},${now.toISOString()},${response.id},20)`);
  const [company] = await db
    .insert(schema.enterprises)
    .values({
      ownerId: owner,
      name: '晨光',
      registrationKey: 'k',
      registration: 'x',
      contact: 'x',
      website: 'x',
      status: 'approved',
    })
    .returning();
  const [ad] = await db
    .insert(schema.promotions)
    .values({
      ownerId: owner,
      enterpriseId: company.id,
      surveyId: survey,
      brand: 'QA',
      budget: 15,
      unitPrice: 1,
      headline: 'x',
      copy: 'x',
      placement: 'both',
      dailyLimit: 2,
    })
    .returning();
  await db.insert(schema.promotionEvents).values(
    [1, 2].map((i) => ({
      campaignId: ad.id,
      viewerId: user,
      servedAt: start,
      viewedAt: start,
      clickedAt: new Date(+start + i * 1000),
      placement: 'complete' as const,
    })),
  );
  await db.execute(
    sql`INSERT INTO merchant_campaigns(survey_id,enterprise_id) VALUES (${survey},${company.id})`,
  );
  await db.execute(sql`WITH c AS (INSERT INTO user_coupons(survey_id,user_id,title,acquired_at) VALUES (${survey},${user},'優惠',${start.toISOString()}) RETURNING id)
 INSERT INTO coupon_redemptions(coupon_id,enterprise_id,operator_id,store,visit,redeemed_at) SELECT id,${company.id},${owner},'QA','new',${now.toISOString()} FROM c`);
}, 90000);
afterAll(async () => {
  await pg.close();
});
it('uses Taipei dates, current quality, last-click attribution, invite activation and redemption cohorts without disclosing contacts', async () => {
  const data = await operations(db, 1, now);
  expect(data).toMatchObject({
    daily: [{ day: '2026-10-09', joined: 2, published: 1, valid: 1, pending: 1, submitted: 2 }],
    views: 2,
    clicks: 2,
    surveyClicks: 2,
    conversions: 1,
    invites: 1,
    activated: 1,
    slow: [{ valid: 1, elapsed: 75 }],
    brands: [{ name: '晨光', issued: 1, redeemed: 1 }],
  });
  expect(JSON.stringify(data)).not.toContain(user);
  expect(JSON.stringify(data)).not.toContain('example.invalid');
  const week = (await operations(db, 7, now)) as { daily: { joined: number }[] };
  expect(week.daily).toHaveLength(7);
  expect(week.daily[5].joined).toBe(1);
  expect(week.daily[0].joined).toBe(0);
});

it('does not count ad points, deposits, unspent escrow or reward pass-through as platform profit', async () => {
  for (const [type, amount, provider, debit, credit] of [
    ['deposit', 500, 'ecpay', 'escrow_ecpay', 'wallet_qa'],
    ['platform_fee', 12, null, 'reward_payable', 'platform_revenue'],
    ['reward_in', 120, null, 'reward_payable', 'wallet_qa'],
    ['refund', 100, null, 'survey_escrow', 'wallet_qa'],
    ['refund', 55, 'rush_guarantee', 'platform_adjustment', 'wallet_qa'],
    ['reward_in', 20, 'growth_referral', 'platform_adjustment', 'wallet_qa'],
    ['reward_in', 300, 'pool_prize', 'reward_payable', 'wallet_qa'],
    ['points_spend', 40, 'promotion', 'points_wallet_qa', 'points_ad_revenue'],
    ['points_spend', 70, null, 'points_wallet_qa', 'points_subscription_revenue'],
  ] as const) {
    const [t] = await db
      .insert(schema.transactions)
      .values({
        userId: owner,
        relatedSurveyId: survey,
        type,
        amount,
        externalProvider: provider,
        status: 'success',
        completedAt: start,
      })
      .returning();
    await db.insert(schema.journalEntries).values([
      { transactionId: t.id, accountName: debit, debitAmount: amount },
      { transactionId: t.id, accountName: credit, creditAmount: amount },
    ]);
  }
  await db.insert(schema.transactions).values([
    { userId: owner, type: 'platform_fee', amount: 999, status: 'pending', completedAt: start },
    { userId: owner, type: 'deposit', amount: 900, status: 'success', completedAt: before },
  ]);
  const data = await operations(db, 1, now);
  expect(data).toMatchObject({
    finance: {
      deposits: 500,
      adPoints: 40,
      subscriptionPoints: 70,
      incomplete: 0,
      models: expect.arrayContaining([
        { model: 'survey', fees: 12, rewards: 120, returned: 100, subsidy: 0 },
        { model: 'rush', fees: 0, rewards: 0, returned: 0, subsidy: 55 },
        { model: 'referral', fees: 0, rewards: 20, returned: 0, subsidy: 20 },
        { model: 'pool', fees: 0, rewards: 300, returned: 0, subsidy: 0 },
      ]),
    },
  });
});

import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { sql } from 'drizzle-orm';
import { it, expect, beforeAll, afterAll, vi } from 'vitest';
import { FULL_SCHEMA_DDL } from '../test-helpers/pglite-ddl';
import { COMMERCE_DDL } from '../db/preview-commerce';
import { PREVIEW_WALLET_DDL } from '../db/preview-wallet';
import * as schema from '../db/schema';
import type { AppDb } from '../db';
import { WalletService } from '../wallet/wallet.service';
import { businessReport, reportOptions } from './business-report';
import { businessPdf, businessDocument, safeLabel } from './business-pdf';
import { BusinessController, baseReward } from './business';
import { retention } from '../admin/retention';

const pg = new PGlite();
const db = drizzle(pg, { schema }) as unknown as AppDb;
const today = new Date('2026-10-08T16:00:00Z');
const ago = (days: number) => new Date(+today - days * 86400000);
let owner: string, other: string, enterprise: string, member: string, trial: string, main: string;
beforeAll(async () => {
  vi.stubEnv('USE_PG_MEM', 'true');
  await pg.exec(FULL_SCHEMA_DDL + PREVIEW_WALLET_DDL + COMMERCE_DDL);
  const people = await db
    .insert(schema.users)
    .values(
      Array.from({ length: 11 }, (_, i) => ({
        role: i < 2 ? ('surveyor' as const) : ('respondent' as const),
        displayName: 'test',
        email: i === 9 ? 'anon+111111111111111111111111@guest.quanwen.local' : i + '@example.invalid',
        deletedAt: i === 10 ? ago(1) : null,
      })),
    )
    .returning();
  [owner, other, member] = people.map((x) => x.id);
  const [co] = await db
    .insert(schema.enterprises)
    .values({
      ownerId: owner,
      name: '企業',
      registration: 'x',
      registrationKey: 'x',
      contact: 'private@example.invalid',
      website: 'x',
      status: 'approved',
    })
    .returning();
  enterprise = co.id;
  const forms = await db
    .insert(schema.surveys)
    .values(
      Array.from({ length: 11 }, (_, i) => ({
        title: i === 2 ? '試辦' : '活動' + i,
        surveyorId: i === 9 ? people[8].id : owner,
        targetCount: 8,
        status: 'closed' as const,
        publishedAt: ago(90),
        isBrandSurvey: true,
        externalUrl: i === 10 ? 'https://example.invalid' : null,
      })),
    )
    .returning();
  main = forms[0].id;
  trial = forms[2].id;
  for (const form of forms.slice(0, 3))
    await db.execute(
      sql`INSERT INTO merchant_campaigns(survey_id,enterprise_id) VALUES(${form.id},${enterprise})`,
    );
  await db.execute(
    sql`INSERT INTO merchant_pilots(enterprise_id,survey_id,state) VALUES(${enterprise},${trial},'ended')`,
  );
  // A crosses midnight after the first day, returns on D1, D7 and D30.
  // B returns on D3. C is too recent. D's first day predates this window.
  const replies = await db
    .insert(schema.surveyResponses)
    .values(
      [
        [2, 0, 40],
        [2, 1, 40],
        [2, 3, 39],
        [2, 4, 33],
        [2, 5, 10],
        [3, 0, 10],
        [3, 1, 7],
        [4, 1, 1],
        [4, 3, 0],
        [5, 3, 70],
        [5, 4, 5],
        [6, 2, 10],
        [7, 0, 11],
        [8, 9, 2],
        [8, 10, 4],
        [9, 6, 5],
        [10, 7, 4],
        [7, 1, 5],
      ].map(([u, s, d], i) => ({
        respondentId: people[u].id,
        surveyId: forms[s].id,
        submittedAt: i === 0 ? new Date(+ago(39) - 1) : ago(d),
        status:
          i === 12
            ? ('pending_review' as const)
            : i === 17
              ? ('rejected' as const)
              : i === 5
                ? ('submitted' as const)
                : ('rewarded' as const),
        qualityBreakdown: i === 5 ? { manuallyApproved: true } : null,
      })),
    )
    .returning();
  const txn = { userId: owner, relatedSurveyId: main, status: 'success' as const };
  await db
    .insert(schema.transactions)
    .values([
      ...[0, 5].map((i) => ({
        ...txn,
        type: 'reward_out' as const,
        amount: 11,
        relatedResponseId: replies[i].id,
      })),
      { ...txn, type: 'refund', amount: 100 },
      { ...txn, type: 'refund', amount: 5, externalProvider: 'rush_guarantee' },
      { ...txn, type: 'reward_out', amount: 11, status: 'pending', relatedResponseId: replies[12].id },
    ]);
  const coupons = await db
    .insert(schema.userCoupons)
    .values(
      [0, 1, 5].map((i) => ({
        surveyId: replies[i].surveyId,
        userId: replies[i].respondentId,
        responseId: replies[i].id,
        title: '飲品',
        brandName: '茶',
        code: 'QW-' + String(i).repeat(20),
      })),
    )
    .returning();
  for (const [i, c] of coupons.slice(0, 2).entries())
    await db.execute(sql`INSERT INTO coupon_redemptions(coupon_id,enterprise_id,operator_id,store,visit)
      VALUES (${c.id},${enterprise},${owner},'門市',${i ? 'unknown' : 'new'})`);
}, 90000);
afterAll(async () => {
  vi.unstubAllEnvs();
  await pg.close();
});
it('uses the publication fee and rush rounding, restricts access and rejects malformed inputs', () => {
  const unused = {} as never;
  const wallet = new WalletService(db, unused, unused, unused, unused, {
    getPlatformFeeRate: () => 0.1,
  } as never);
  const controller = new BusinessController(db, wallet);
  const request = { user: { id: owner, role: 'surveyor' as const } };
  expect(
    controller.plans(request, baseReward.parse('10')).map((x) => [x.days, x.unitReward, x.fee, x.ceiling]),
  ).toEqual([
    [14, 10, 1, null],
    [7, 12, 2, null],
    [3, 15, 2, null],
    [1, 18, 2, 5000],
  ]);
  expect(controller.plans(request, 0)).toEqual([
    { tier: 'standard', days: null, unitReward: 0, fee: 0, ceiling: null },
  ]);
  expect(() => controller.plans({ user: { id: member, role: 'respondent' } }, 10)).toThrow();
  for (const value of ['-1', '1001', '', '0.5', '1e1'])
    expect(baseReward.safeParse(value).success).toBe(false);
});
it('deduplicates attendance, nets only guarantees, isolates trials and creates an anonymous PDF', async () => {
  const report = await businessReport(db, owner, 'all');
  expect(report.campaigns).toHaveLength(2);
  expect(report.campaigns.find((c) => c.id === main)).toMatchObject({
    valid: 2,
    pending: 1,
    gross: 22,
    reimbursed: 5,
    issued: 2,
    redeemed: 1,
  });
  expect(report).toMatchObject({ visitors: 1, stores: [{ redeemed: 2, visitors: 1, fresh: 1, known: 1 }] });
  expect(await reportOptions(db, owner)).toHaveLength(3);
  expect((await businessReport(db, owner, trial)).campaigns).toMatchObject([
    { trial: true, valid: 1, issued: 0 },
  ]);
  const doc = JSON.stringify(businessDocument(report));
  for (const value of [member, owner, main, trial, '試辦', 'example.invalid', 'QW-'])
    expect(doc).not.toContain(value);
  expect(doc).toContain('66.7%');
  expect(safeLabel('foo@example.invalid QW-1234567890ABCDEF1234 0912345678')).not.toMatch(/example|1234/);
  expect((await businessPdf(report)).subarray(0, 5).toString()).toBe('%PDF-');
}, 30000);
it('uses mature Taipei cohorts, deduplicates daily activity and excludes guests, closed pilots and rejected replies', async () => {
  const d = await retention(db, 8, today);
  expect(d).toMatchObject({
    until: '2026-10-08',
    since: '2026-08-14',
    active: 4,
    returning: 1,
    totals: { members: 3, n1: 2, d1: 1, n7: 2, d7: 1, n30: 1, d30: 1, week: 2 },
  });
  expect(d.buckets).toHaveLength(8);
  expect(d.buckets[0]).toMatchObject({ members: 1, n1: 0, n7: 0, n30: 0 });
  expect(JSON.stringify(d)).not.toContain(member);
  expect((await retention(db, 12, today)).returning).toBe(0);
});
it('rechecks access on download even after the selector has loaded', async () => {
  expect(await reportOptions(db, other)).toHaveLength(0);
  await expect(businessReport(db, other, main)).rejects.toThrow('查無');
  await db.execute(sql`UPDATE promotion_enterprises SET status='revoked' WHERE id=${enterprise}`);
  await expect(businessReport(db, owner, 'all')).rejects.toThrow('查無');
});

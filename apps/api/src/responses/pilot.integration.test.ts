import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { eq, sql } from 'drizzle-orm';
import type { AppDb } from '../db';
import * as schema from '../db/schema';
import { FULL_SCHEMA_DDL } from '../test-helpers/pglite-ddl';
import { PREVIEW_WALLET_DDL } from '../db/preview-wallet';
import { COMMERCE_DDL } from '../db/preview-commerce';
import { PILOT_DDL } from '../db/preview-pilot';
import { PilotController, feedback, selection } from './pilot';
import { publishContract } from '../surveys/publish-contract';

const pg = new PGlite();
const db = drizzle(pg, { schema }) as unknown as AppDb;
const api = new PilotController(db);
const admin = { user: { role: 'admin' as const, id: crypto.randomUUID() } };
const shops = Array.from({ length: 7 }, () => ({
  user: { role: 'surveyor' as const, id: crypto.randomUUID() },
  id: crypto.randomUUID(),
}));
const [a, b, c, d, e, f, g] = shops;
const invite = (shop: typeof a) => api.invite(admin, { enterpriseId: shop.id });
const get = async (shop: typeof a) => (await api.mine(shop)).pilot;
beforeAll(async () => {
  vi.stubEnv('USE_PG_MEM', 'true');
  await pg.exec(FULL_SCHEMA_DDL + PREVIEW_WALLET_DDL + COMMERCE_DDL + PILOT_DDL + PILOT_DDL);
  await db
    .insert(schema.users)
    .values(
      [admin, ...shops].map(({ user }, i) => ({ ...user, displayName: 'test', email: i + '@pilot.invalid' })),
    );
  await db.insert(schema.enterprises).values(
    shops.map((s, i) => ({
      id: s.id,
      ownerId: s.user.id,
      name: '試營運' + i,
      contact: 'private-contact',
      registration: 'private-id',
      registrationKey: s.id,
      website: 'example.invalid',
      status: s === g ? ('pending' as const) : ('approved' as const),
    })),
  );
}, 90000);
afterAll(async () => {
  vi.unstubAllEnvs();
  await pg.close();
});

it('reserves five verified seats, rejects duplicates, expires and releases seats, and notifies only invitees', async () => {
  await expect(api.admin(a)).rejects.toThrow('管理員');
  await expect(invite(g)).rejects.toThrow('已認證');
  await expect(api.invite({ user: { id: a.user.id, role: 'admin' } }, { enterpriseId: a.id })).rejects.toThrow(
    '其他',
  );
  await invite(a);
  await expect(invite(a)).rejects.toThrow('已有');
  expect(await get(b)).toBeNull();
  await Promise.all([b, c, d, e].map(invite));
  await expect(invite(f)).rejects.toThrow('已滿');
  expect(await db.select().from(schema.notifications)).toHaveLength(5);
  const { id } = await get(b);
  await expect(api.decide(c, id, { action: 'accept' })).rejects.toThrow();
  await db.execute(sql`UPDATE merchant_pilots SET expires_at=now()-interval '1 hour' WHERE id=${id}`);
  await expect(api.decide(b, id, { action: 'accept' })).rejects.toThrow();
  expect((await get(b)).state).toBe('expired');
  await invite(f);
  await api.decide(c, (await get(c)).id, { action: 'decline' });
  await api.decide(admin, (await get(f)).id, { action: 'cancel' });
  await invite(b);
  expect(JSON.stringify(await api.admin(admin))).not.toContain('private-');
});

it('draft setup is atomic, private, editable and never publishes or charges on enrolment', async () => {
  const { id } = await get(a);
  const setup = { target: 2, reward: 10, coupon: '咖啡一杯' };
  expect(selection.safeParse({ ...setup, reward: -1 }).success).toBe(false);
  await expect(api.select(a, id, setup)).rejects.toThrow();
  await api.decide(a, id, { action: 'accept' });
  await expect(api.decide(a, id, { action: 'accept' })).rejects.toThrow();
  await expect(api.select(b, id, setup)).rejects.toThrow();
  const res = await Promise.allSettled([api.select(a, id, setup), api.select(a, id, setup)]);
  expect(res.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
  const pilot = await get(a);
  expect(pilot.survey).toMatchObject({ questions: 5, status: 'draft', tracked: false, coupon: setup.coupon });
  expect(await db.select().from(schema.transactions)).toHaveLength(0);
  const other = (await get(b)).id;
  await api.decide(b, other, { action: 'accept' });
  await expect(api.select(b, other, { surveyId: pilot.survey!.id })).rejects.toThrow();
  await expect(api.intent(a, id, { choice: 'maybe', revision: 0, followOn: null, reason: '' })).rejects.toThrow();
  await expect(api.decide(admin, id, { action: 'end' })).rejects.toThrow();
  const [form] = await db.select().from(schema.surveys).where(eq(schema.surveys.id, pilot.survey!.id));
  await db.transaction((tx) => publishContract(tx, form, { lockSurveyBudget: vi.fn() } as never));
  expect((await get(a)).survey!.tracked).toBe(true);
  await expect(api.unlink(a, id, { surveyId: form.id })).rejects.toThrow('無法解除');
  await db
    .update(schema.surveys)
    .set({ audienceCriteria: { requiredTagIds: [], tagMatchMode: 'any' } })
    .where(eq(schema.surveys.id, form.id));
  expect((await get(a)).survey).toMatchObject({ restricted: false });
});

it('counts only audited replies, net actual spend, issued coupons and redemptions without multiplying joins', async () => {
  const surveyId = (await get(a)).survey!.id;
  const replies = await db
    .insert(schema.surveyResponses)
    .values(
      [b, c, d, e].map((s, i) => ({
        surveyId,
        respondentId: s.user.id,
        status: (['submitted', 'rewarded', 'submitted', 'rejected'] as const)[i],
        qualityScore: i === 0 ? 75 : null,
        qualityBreakdown: i === 0 ? { status: 'passed' } : null,
      })),
    )
    .returning();
  const owner = { userId: a.user.id, relatedSurveyId: surveyId, status: 'success' as const };
  await db
    .insert(schema.transactions)
    .values([
      ...replies
        .slice(0, 2)
        .map((r) => ({ ...owner, type: 'reward_out' as const, amount: 11, relatedResponseId: r.id })),
      { ...owner, type: 'reward_out', amount: 22, status: 'pending' },
      { ...owner, type: 'platform_fee', amount: 1, relatedResponseId: replies[0].id },
      { ...owner, type: 'refund', amount: 11 },
      { ...owner, type: 'refund', amount: 5, externalProvider: 'rush_guarantee' },
    ]);
  const [coupon] = await db
    .insert(schema.userCoupons)
    .values(
      [b, c].map((s, i) => ({
        surveyId,
        userId: s.user.id,
        responseId: replies[i].id,
        brandName: 'test',
        title: 'test',
        code: 'QW-' + String(i).repeat(20),
      })),
    )
    .returning();
  await db.execute(sql`INSERT INTO coupon_redemptions(coupon_id,enterprise_id,operator_id,store,visit)
      VALUES (${coupon.id},${a.id},${a.user.id},'測試','new')`);
  const report = await get(a);
  expect(report).toMatchObject({
    valid: 2,
    pending: 1,
    gross: 22,
    reimbursed: 5,
    issued: 2,
    redeemed: 1,
    visitors: 1,
    fresh: 1,
  });
  expect((await get(b)).valid).toBe(0);
  expect(JSON.stringify(report)).not.toContain(coupon.code);
});

it('locks feedback to the owner, versions edits and prevents duplicate or stale follow-ups', async () => {
  const { id } = await get(a);
  const answer = { choice: 'maybe' as const, reason: '希望有更多填答', followOn: '2099-01-01', revision: 0 };
  expect(feedback.safeParse({ ...answer, choice: 'no' }).success).toBe(false);
  await expect(api.intent(a, id, { ...answer, followOn: '2020-02-01' })).rejects.toThrow();
  await expect(api.intent(b, id, answer)).rejects.toThrow();
  await api.intent(a, id, answer);
  await expect(api.intent(a, id, answer)).rejects.toThrow();
  await expect(api.contact(b, id, { revision: 1 })).rejects.toThrow();
  await expect(api.contact(admin, id, { revision: 1 })).rejects.toThrow();
  await db.execute(
    sql`UPDATE pilot_intents SET follow_on=(now() AT TIME ZONE 'Asia/Taipei')::date WHERE pilot_id=${id}`,
  );
  await api.contact(admin, id, { revision: 1 });
  await expect(api.contact(admin, id, { revision: 1 })).rejects.toThrow();
  await api.intent(a, id, { ...answer, revision: 1, choice: 'no', followOn: null });
  await expect(api.contact(admin, id, { revision: 2 })).rejects.toThrow();
  expect((await get(a)).history).toMatchObject([
    { choice: 'no', contactedAt: null },
    { choice: 'maybe', contactedAt: expect.any(String) },
  ]);
  await db.update(schema.enterprises).set({ status: 'revoked' }).where(eq(schema.enterprises.id, a.id));
  expect(await get(a)).toBeNull();
  await expect(api.intent(a, id, { ...answer, revision: 2 })).rejects.toThrow();
});

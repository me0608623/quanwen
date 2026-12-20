import { it, expect, vi } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { eq } from 'drizzle-orm';
import * as schema from '../db/schema';
import type { AppDb } from '../db';
import { FULL_SCHEMA_DDL } from '../test-helpers/pglite-ddl';
import { COMMERCE_DDL } from '../db/preview-commerce';
import { CouponsService } from '../wallet/coupons.service';
import { SurveysService } from '../surveys/surveys.service';
import { ResponsesService } from './responses.service';
import { MerchantController } from './merchant';

it('binds verified issuer, keeps one code per member, redeems atomically and counts only confirmed visits', async () => {
  const pg = new PGlite();
  try {
    await pg.exec(FULL_SCHEMA_DDL + COMMERCE_DDL + COMMERCE_DDL);
    const db = drizzle(pg, { schema }) as unknown as AppDb;
    const [alice,bob,member,second] = await db.insert(schema.users).values(
      (['surveyor','surveyor','respondent','respondent'] as const)
        .map((role,i) => ({ role, displayName: role, email: i+'@demo.invalid' }))).returning();
    const surveys = new SurveysService(db, {} as never, {} as never, { lockSurveyBudget: vi.fn() } as never, {} as never);
    const service = new CouponsService(db);
    const merchant = new MerchantController(db);
    const req = { user: alice };
    const expiresAt = new Date(Date.now() + 30 * 86400000);
    const [survey] = await db.insert(schema.surveys).values({ title: '商店體驗', surveyorId: alice.id, isBrandSurvey: true,
      couponTitle: '一杯茶', couponExpiresAt: expiresAt, aiReviewEnabled: false, rewardPoints: 0 }).returning();
    await db.insert(schema.surveyQuestions).values({ surveyId: survey.id, title: '問題', type: 'rating', sortOrder: 0 });
    await expect(surveys.publish(survey.id, alice.id)).rejects.toThrow('企業認證');
    const [company] = await db.insert(schema.enterprises).values([alice,bob].map(owner => ({
      ownerId: owner.id, status: 'approved' as const, registrationKey: owner.id, name: '茶店', registration: 'test',
      contact: 'test', website: 'test',
    }))).returning();
    await surveys.publish(survey.id, alice.id);
    const responses = new ResponsesService(db, {} as never, {} as never, service, {} as never, {} as never,
      {} as never, {} as never, {} as never);
    await db.update(schema.surveys).set({audienceCriteria:{region:['台北市'],districts:['台北市/信義區']}})
      .where(eq(schema.surveys.id,survey.id));
    await expect(responses.getPublicSurvey(survey.id)).rejects.toThrow('會員');
    await expect(responses.getPublicSurvey(survey.id,member.id)).rejects.toThrow('受眾條件');
    await expect(responses.submitResponse(survey.id,member.id,{answers:[]})).rejects.toThrow('受眾條件');
    for (const user of [member,member,second]) await service.issueForResponse({
      userId: user.id, surveyId: survey.id, responseId: crypto.randomUUID(), brandName: '茶店', title: '一杯茶', expiresAt,
    });
    const tickets = await db.select().from(schema.userCoupons);
    expect(new Set(tickets.map(t => t.code)).size).toBe(2);
    expect(tickets).toHaveLength(2);
    const code = tickets[0].code!;
    const input = { code, store: '東店', visit: 'new' as const };
    await expect(service.markUsed(member.id, tickets[0].id)).rejects.toThrow();
    await expect(merchant.redeem({user:bob}, input)).rejects.toThrow('查無');
    await expect(merchant.inspect(req, {code})).resolves.toMatchObject({title:'一杯茶'});
    const attempts = await Promise.allSettled([merchant.redeem(req,input),merchant.redeem(req,input)]);
    expect(attempts.filter(t => t.status==='fulfilled')).toHaveLength(1);
    await expect(merchant.inspect(req,{code})).rejects.toThrow('已核銷');
    const report = await merchant.report(req);
    expect(report.total).toMatchObject({issued:2,redeemed:1,visitors:1,known:1,fresh:1,cost:0});
    expect(report.surveys).toHaveLength(1);
    expect(report.stores).toMatchObject([{store:'東店',redeemed:1}]);
    expect(JSON.stringify(report)).not.toContain(member.id);
    expect((await merchant.report({user:bob})).total).toMatchObject({issued:0});
    await db.update(schema.userCoupons).set({ expiresAt:new Date(0) }).where(eq(schema.userCoupons.id,tickets[1].id));
    await expect(merchant.redeem(req,{...input,code:tickets[1].code!})).rejects.toThrow('過期');
    await db.update(schema.enterprises).set({status:'revoked'}).where(eq(schema.enterprises.id,company.id));
    await expect(merchant.inspect(req,{code})).rejects.toThrow('查無');
  } finally { await pg.close(); }
},90000);

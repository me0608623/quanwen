import { pauses, conversion } from './conversion';
import { FILL_DRAFTS_DDL } from '../db/fill-drafts';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { eq, sql } from 'drizzle-orm';
import { createHmac, randomUUID } from 'node:crypto';
import { it, expect, vi, beforeAll, afterAll } from 'vitest';
import { FULL_SCHEMA_DDL } from '../test-helpers/pglite-ddl';
import { PREVIEW_WALLET_DDL } from '../db/preview-wallet';
import { COMMERCE_DDL } from '../db/preview-commerce';
import { GROWTH_DDL } from '../db/preview-growth';
import * as schema from '../db/schema';
import type { AppDb } from '../db';
import { CryptoService } from '../common/crypto.service';
import { ReconciliationService } from '../wallet/reconciliation.service';
import { Referrals } from './referrals';
import { Leads, LeadInput } from './leads';
import { LineAlerts } from './line-alerts';
import { recommend, rankEligible } from './recommendations';

const pg = new PGlite();
const db = drizzle(pg, { schema }) as unknown as AppDb;
const refs = new Referrals(db);
const box = new CryptoService();
let owner: string,
  other: string,
  host: string,
  guest: string,
  late: string,
  survey: string,
  enterprise: string;
beforeAll(async () => {
  await pg.exec(FULL_SCHEMA_DDL + PREVIEW_WALLET_DDL + COMMERCE_DDL + GROWTH_DDL + GROWTH_DDL);
  const members = await db
    .insert(schema.users)
    .values(
      (['surveyor', 'surveyor', 'respondent', 'respondent', 'respondent'] as const).map((role, i) => ({
        email: i + '@growth.invalid',
        displayName: 'qa',
        emailVerified: true,
        role,
      })),
    )
    .returning();
  [owner, other, host, guest, late] = members.map((u) => u.id);
  await db
    .insert(schema.respondentProfiles)
    .values([host, guest, late].map((userId) => ({ userId, reputationScore: 90, region: '台北市' })));
  const [org] = await db
    .insert(schema.enterprises)
    .values({
      ownerId: owner,
      name: '試營運',
      registrationKey: owner,
      registration: 'test',
      contact: 'test',
      website: 'test',
      status: 'approved',
    })
    .returning();
  enterprise = org.id;
  const [form] = await db
    .insert(schema.surveys)
    .values({
      title: '測試',
      surveyorId: owner,
      status: 'published',
      category: 'academic',
      rewardPoints: 0,
      isBrandSurvey: true,
    })
    .returning();
  survey = form.id;
  await db.execute(
    sql`INSERT INTO merchant_campaigns(survey_id,enterprise_id) VALUES(${survey},${enterprise})`,
  );
}, 90000);
afterAll(async () => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  await pg.close();
});

it('refuses self, shared device, duplicate, late and unverified invitations and posts two balanced credits only once', async () => {
  const browser = randomUUID();
  const code = (await refs.issue(host, browser)).code!;
  await expect(refs.join(host, randomUUID(), code)).rejects.toThrow('自己的');
  await expect(refs.join(guest, browser, code)).rejects.toThrow('無法綁定');
  await db.update(schema.users).set({ emailVerified: false }).where(eq(schema.users.id, late));
  await expect(refs.join(late, randomUUID(), code)).rejects.toThrow('驗證');
  await db
    .update(schema.users)
    .set({ emailVerified: true, createdAt: new Date(0) })
    .where(eq(schema.users.id, late));
  await expect(refs.join(late, randomUUID(), code)).rejects.toThrow('14 天');
  const trials = await Promise.allSettled([
    refs.join(guest, randomUUID(), code),
    refs.join(guest, randomUUID(), code),
  ]);
  expect(trials.filter((t) => t.status === 'fulfilled')).toHaveLength(1);
  const {
    rows: [r],
  } = await db.execute<{ id: string }>(sql`SELECT id FROM referrals WHERE invitee=${guest}`);
  await db
    .insert(schema.surveyResponses)
    .values({
      surveyId: survey,
      respondentId: guest,
      status: 'pending_review',
      submittedAt: new Date(Date.now() + 1000),
    });
  expect(await refs.settle(r.id)).toBe(false);
  await db
    .update(schema.surveyResponses)
    .set({ status: 'submitted', qualityScore: 90, qualityBreakdown: { status: 'passed' } })
    .where(eq(schema.surveyResponses.respondentId, guest));
  vi.stubEnv('USE_PG_MEM', 'true');
  await Promise.all([refs.recover(), refs.recover()]);
  expect(await refs.settle(r.id)).toBe(false);
  expect(await refs.summary(host)).toMatchObject({ paid: 1, earned: 20, pending: 0 });
  expect(await refs.summary(guest)).toMatchObject({ joined: 'paid' });
  expect((await pg.query('SELECT cash_balance FROM wallets')).rows).toEqual([
    { cash_balance: 20 },
    { cash_balance: 20 },
  ]);
  expect(
    (await new ReconciliationService(db, {} as never).runDaily(false)).invariants.filter((i) => !i.pass),
  ).toEqual([]);
});

it('ranks only supplied eligible tasks and explains interests, location, reputation and accepted history', async () => {
  const base = {
    publishedAt: new Date(),
    externalUrl: null,
    category: 'academic',
    audienceCriteria: { region: ['台北市'] },
    rewardPoints: 200,
    id: 'a',
  };
  const tasks = await recommend(db, guest, [
    { ...base, id: 'b', category: 'health', audienceCriteria: {}, rewardPoints: 0 },
    base,
  ]);
  expect(tasks[0].id).toBe('a');
  expect(tasks[0].recommendation.reasons).toEqual(['符合所在地區', '信譽達標', '常填的類別']);
  expect(
    rankEligible([{ ...base, audienceCriteria: { requiredTagIds: ['tea'] } }], {
      tags: ['tea'],
      region: null,
      district: null,
      reputation: 90,
      recent: [],
    })[0].recommendation.reasons,
  ).toContain('符合興趣標籤');
});
it('requires separate consent, encrypts contacts, scopes merchant access and erases data on withdrawal or expiry', async () => {
  const leads = new Leads(db, box);
  const payload = {
    consent: true as const,
    enterprise,
    version: 1 as const,
    name: '試營運',
    contact: 'lead@growth.invalid',
  };
  expect(LeadInput.safeParse({ ...payload, consent: false }).success).toBe(false);
  await expect(leads.toggle(other, survey, true)).rejects.toThrow();
  await expect(leads.grant(guest, survey, payload)).rejects.toThrow();
  await leads.toggle(owner, survey, true);
  expect((await leads.offer(guest, survey)).offer).toMatchObject({ eligible: true });
  await expect(leads.grant(late, survey, payload)).rejects.toThrow();
  const result = await leads.grant(guest, survey, payload);
  const id = String(result.id);
  await expect(leads.grant(guest, survey, payload)).rejects.toThrow();
  expect(await leads.campaigns(owner)).toMatchObject([{ enabled: true, total: 1 }]);
  expect(await leads.list(other, survey)).toEqual([]);
  await expect(leads.manage(other, id, 'reveal')).rejects.toThrow();
  // Even a legacy campaign with a pre-existing consent becomes inaccessible to
  // marketing tools once it belongs to the closed pilot. Withdrawal remains available.
  const mode=process.env.USE_PG_MEM;
  vi.stubEnv('USE_PG_MEM','true');
  try {
    await db.execute(sql`INSERT INTO merchant_pilots(enterprise_id,survey_id,state) VALUES(${enterprise},${survey},'accepted')`);
    expect(await leads.campaigns(owner)).toEqual([]);
    expect((await leads.offer(guest,survey)).offer).toBeNull();
    await expect(leads.toggle(owner,survey,true)).rejects.toThrow();
    expect(await leads.list(owner,survey)).toEqual([]);
    await expect(leads.manage(owner,id,'reveal')).rejects.toThrow();
    expect(await leads.mine(guest)).toHaveLength(1);
  } finally {
    await db.execute(sql`DELETE FROM merchant_pilots WHERE survey_id=${survey}`);
    vi.stubEnv('USE_PG_MEM',mode);
  }
  expect(JSON.stringify(await leads.list(owner, survey))).not.toContain(payload.contact);
  expect(JSON.stringify((await pg.query('SELECT * FROM lead_consents')).rows)).not.toContain(payload.contact);
  expect(await leads.manage(owner, id, 'reveal')).toEqual({ contact: payload.contact });
  await leads.withdraw(late, id);
  expect(await leads.mine(guest)).toHaveLength(1);
  await leads.withdraw(guest, id);
  await expect(leads.manage(owner, id, 'reveal')).rejects.toThrow();
  await db
    .insert(schema.surveyResponses)
    .values({ surveyId: survey, respondentId: late, status: 'rewarded', submittedAt: new Date() });
  await leads.grant(late, survey, payload);
  await pg.exec("UPDATE lead_consents SET expires_at=now()-interval '1 second'");
  expect(await leads.list(owner, survey)).toEqual([]);
  await leads.purge();
  expect((await pg.query('SELECT id FROM lead_consents WHERE contact_cipher IS NOT NULL')).rows).toHaveLength(
    0,
  );
});

it('checks signed LINE binding, PIN, retry keys, four event types, opt-out and duplicate webhooks with no network', async () => {
  const service = new LineAlerts(db, box, {
    getAvailableSurveys: async () => [{ publishedAt: new Date(Date.now() + 1000) }],
  } as never);
  vi.stubEnv('LINE_OFFICIAL_ACCOUNT_ID', '');
  expect(await service.status(guest)).toMatchObject({ available: false, linked: false });
  const secret = randomUUID();
  vi.stubEnv('QUANWEN_PREVIEW', '1');
  vi.stubEnv('LINE_MESSAGING_CHANNEL_SECRET', secret);
  vi.stubEnv('LINE_MESSAGING_CHANNEL_ACCESS_TOKEN', randomUUID());
  vi.stubEnv('LINE_OFFICIAL_ACCOUNT_ID', '@channel');
  const fetchStub = vi.fn(async (_url: string, _init: RequestInit) => new Response('{}'));
  vi.stubGlobal('fetch', fetchStub);
  const { message } = await service.start(guest);
  const body = Buffer.from(
    JSON.stringify({
      events: [
        {
          type: 'message',
          source: { type: 'user', userId: 'U' + 'a'.repeat(32) },
          message: { type: 'text', text: message },
          replyToken: 'reply',
        },
      ],
    }),
  );
  const sig = createHmac('sha256', secret).update(body).digest('base64');
  await expect(service.receive(body, 'wrong')).rejects.toThrow();
  await service.receive(body, sig);
  await service.receive(body, sig);
  expect(fetchStub).toHaveBeenCalledTimes(1);
  const pin = String(fetchStub.mock.calls[0][1].body).match(/\d{6}/)![0];
  const all = { tasks: true, match: true, reward: true, coupon: true };
  await expect(service.finish(guest, '000000', all)).rejects.toThrow();
  await service.finish(guest, pin, all);
  await expect(service.finish(guest, pin, all)).rejects.toThrow();
  await db.execute(sql`UPDATE transactions SET completed_at=now() WHERE user_id=${guest}`);
  await db.execute(sql`INSERT INTO mutual_pairs(status,a_user_id,a_survey_id,matched_at,expires_at)
    VALUES('matched',${guest},${survey},now(),now()+interval '1 day')`);
  await db.execute(
    sql`INSERT INTO user_coupons(user_id,title,expires_at) VALUES(${guest},'private name',now()+interval '2 days')`,
  );
  fetchStub.mockResolvedValueOnce(new Response('{}', { status: 429 }));
  await Promise.all([service.tick(), service.tick()]);
  expect(fetchStub).toHaveBeenCalledTimes(5);
  await pg.exec("UPDATE line_outbox SET due_at=now() WHERE state='ready'");
  fetchStub.mockResolvedValueOnce(
    new Response('{}', { status: 409, headers: { 'x-line-accepted-request-id': 'id' } }),
  );
  await service.tick();
  await service.tick();
  expect(fetchStub).toHaveBeenCalledTimes(6);
  expect(fetchStub.mock.calls[1][1].headers).toEqual(fetchStub.mock.calls[5][1].headers);
  expect(JSON.stringify(fetchStub.mock.calls)).not.toContain('private name');
  expect((await pg.query("SELECT id FROM line_outbox WHERE state='accepted'")).rows).toHaveLength(4);
  await service.preferences(guest, { ...all, coupon: false });
  await db.execute(
    sql`INSERT INTO user_coupons(user_id,title,expires_at) VALUES(${guest},'private name',now()+interval '1 day')`,
  );
  await service.tick();
  expect(fetchStub).toHaveBeenCalledTimes(6);
  await service.unlink(guest);
  expect((await service.status(guest)).linked).toBe(false);
});

it('uses recent opens only for their owner and drops old or submitted activity', async () => {
  const [opened] = await db.insert(schema.surveys).values({
    title: '閱讀習慣', surveyorId: owner, status: 'published', type: 'standard',
    category: 'education', targetCount: 10,
  }).returning();
  const task = { publishedAt: new Date(), rewardPoints: 5, externalUrl: null, audienceCriteria: {} };
  const candidates = [{ ...task, id: 'a', category: 'tech' }, { ...task, id: 'b', category: 'education' }];
  const mode = process.env.USE_PG_MEM;
  vi.stubEnv('USE_PG_MEM', 'true');
  try {
    await db.execute(sql`INSERT INTO task_journeys(member_id,survey_id,opened_at,last_seen,stage)
      VALUES (${host},${opened.id},now(),now(),0)`);
    const list = await recommend(db, host, Promise.resolve(candidates));
    expect(list.map(t => t.id)).toEqual(['b','a']);
    expect(list[0].recommendation.reasons).toContain('與近期瀏覽的問卷同類');
    expect((await recommend(db, guest, candidates))[0].id).toBe('a');
    await db.execute(sql`UPDATE task_journeys SET last_seen=now()-interval '15 days' WHERE survey_id=${opened.id}`);
    expect((await recommend(db, host, candidates))[0].id).toBe('a');
    await db.execute(sql`UPDATE task_journeys SET last_seen=now() WHERE survey_id=${opened.id}`);
    await db.insert(schema.surveyResponses).values({ surveyId: opened.id, respondentId: host,
      status: 'pending_review', submittedAt: new Date() });
    expect((await recommend(db, host, candidates))[0].id).toBe('a');
    expect(rankEligible(candidates, {
      tags: [], region: null, district: null, reputation: 60, recent: ['tech'], viewed: Array(20).fill('education'),
    })[0].id).toBe('a');
  } finally { vi.stubEnv('USE_PG_MEM', mode); }
});

it('restricts attribution to this creator, counts viewers once and excludes stale or protected draft hints', async () => {
  await pg.exec(FILL_DRAFTS_DDL);
  const [s] = await db.insert(schema.surveys).values({
    title:'conversion', surveyorId:owner, status:'published', rewardPoints:0,
  }).returning();
  const fields = await db.insert(schema.surveyQuestions).values([false,true].map(encrypted => ({
    surveyId:s.id, type:'text' as const, title:'choice', config:{encrypted},
  }))).returning();
  await expect(conversion(db,s.id,other)).rejects.toMatchObject({status:404});
  expect((await conversion(db,s.id,owner)).funnel).toBeNull();
  const users = await db.insert(schema.users).values(Array.from({length:10},(_,i)=>({
    displayName:'reader',email:'conversion'+i+'@growth.invalid',role:'respondent' as const,
  }))).returning();
  for (const [i,u] of users.entries()) {
    const key = randomUUID();
    const revision = randomUUID();
    pauses.remember([s.id,key,revision].join(':'), fields[i%2].id, Date.now()-1200000);
    await db.execute(sql`INSERT INTO fill_drafts (survey_id,owner_hash,scope,revision,payload,updated_at,expires_at)
      VALUES (${s.id},${key},'scope',${revision},'never read',now()-interval '20 minutes',now()+interval '1 hour')`);
    await db.execute(sql`INSERT INTO task_recommendations (member_id,survey_id,day,source,fresh,low,seen_at,clicked_at,started_at)
      SELECT ${u.id},${s.id},current_date-j,'new',true,true,now()-interval '1 hour',
        CASE WHEN ${i}::int<8 THEN now()-interval '30 minutes' END,
        CASE WHEN ${i}::int<6 THEN now()-interval '20 minutes' END FROM generate_series(0,1) AS j`);
    if(i<4) await db.execute(sql`INSERT INTO survey_responses (survey_id,respondent_id,status,submitted_at)
      VALUES(${s.id},${u.id},${i<3?'rewarded':'submitted'},now())`);
  }
  expect(await conversion(db,s.id,owner)).toEqual({
    funnel:{seen:10,clicked:8,started:6,sent:4,valid:3}, paused:[{question:fields[0].id,count:5}],
  });
  await db.execute(sql`UPDATE fill_drafts SET revision=gen_random_uuid() WHERE survey_id=${s.id}`);
  expect((await conversion(db,s.id,owner)).paused).toEqual([]);
},30000);

import { describe, beforeAll, beforeEach, afterAll, expect, it, vi } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { FULL_SCHEMA_DDL } from '../test-helpers/pglite-ddl';
import { PREVIEW_WALLET_DDL } from '../db/preview-wallet';
import { application, decision, EnterpriseService } from './enterprises';
import { CryptoService } from '../common/crypto.service';
import { promotionInput, PromotionsService } from './promotions';
import { matrixStats } from './matrix-stats';

const db = new PGlite();
const owner = { id: '11111111-1111-4111-8111-111111111111', role: 'surveyor' as const };
const viewer = '22222222-2222-4222-8222-222222222222';
const surveyId = '33333333-3333-4333-8333-333333333333';
const input = { kind: 'brand', budget: 10, headline: '品牌體驗', placement: 'list', dailyLimit: 1, url: 'https://example.com/' };
const admin = { id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', role: 'admin' as const };
const other = '99999999-9999-4999-8999-999999999999';
const company = { name: '測試書房', registration: '12345678', website: 'https://example.com', contact: 'team@example.com' };
const enterprises = new EnterpriseService(drizzle(db) as never, new CryptoService());
const available = vi.fn().mockResolvedValue([]);
const service = new PromotionsService(drizzle(db) as never, { getAvailableSurveys: available } as never);

describe('enterprise placements', () => {
  beforeAll(async () => {
    await db.exec(FULL_SCHEMA_DDL + PREVIEW_WALLET_DDL);
    await db.exec(`INSERT INTO users(id,email,role,display_name) VALUES
      ('${owner.id}','owner@example.test','surveyor','owner'), ('${viewer}','viewer@example.test','respondent','viewer'),
      ('${admin.id}','admin@example.test','admin','admin'), ('${other}','other@example.test','surveyor','other');
      INSERT INTO wallets(user_id,points_balance) VALUES ('${owner.id}',100);
      INSERT INTO surveys(id,surveyor_id,title,status,target_count) VALUES ('${surveyId}','${owner.id}','受眾','published',20);`);
  });
  beforeEach(async () => {
    await db.exec("TRUNCATE promotion_enterprises, transactions, survey_responses CASCADE; UPDATE wallets SET points_balance=100;");
    available.mockResolvedValue([]);
    const row = await enterprises.apply(owner, company);
    await enterprises.review(admin, row.id, { status: 'approved', reason: '' });
  });
  afterAll(() => db.close());

  it('allows only specific placements, limits and safe destinations', async () => {
    for (const invalid of [{ unitPrice: 0 }, { budget: 0 }, { spent: 10 }, { brand: '假冒' }, { url: 'javascript:alert(1)' }, { url: 'https://a:b@example.com' },
      { dailyLimit: 4 }, { placement: 'answer' }, { surveyId }, { active: true }]) {
      expect(promotionInput.safeParse({ ...input, ...invalid }).success).toBe(false);
    }
    await expect(service.create({ id: viewer, role: 'respondent' }, promotionInput.parse(input))).rejects.toThrow();
  });

  it('filters a standalone ad by shop radius before charging a frequency slot', async () => {
    const { ResponsesService } = await import('./responses.service');
    const matcher = { db: drizzle(db), audienceFilter: ResponsesService.prototype.audienceFilter };
    const ads = new PromotionsService(drizzle(db) as never, matcher as never);
    const targeting = { near: { lat:25.03, lng:121.52, radiusKm:3, address:'台北' } };
    const ad = await ads.create(owner,promotionInput.parse({...input,targeting}));
    await ads.setActive(owner,ad.id,true);
    const here = {lat:25.04,lng:121.52,accuracy:50,at:Date.now()};
    expect((await ads.serve(viewer,'list')).ad).toBeNull();
    expect((await ads.serve(viewer,'list',{...here,lat:25.08})).ad).toBeNull();
    expect((await ads.serve(viewer,'list',here)).ad?.id).toBe(ad.id);
    expect((await ads.list(owner))[0].deliveries).toBe(1);
  });

  it('starts paused and atomically caps across concurrent requests, with owner-only management', async () => {
    const ad = await service.create(owner, promotionInput.parse(input));
    expect((await service.serve(viewer, 'list')).ad).toBeNull();
    await expect(service.setActive({ ...owner, id: viewer }, ad.id, true)).rejects.toThrow();
    await service.setActive(owner, ad.id, true);
    expect((await service.serve(owner.id, 'list')).ad).toBeNull();
    expect((await service.serve(viewer, 'complete')).ad).toBeNull();
    const results = await Promise.all([service.serve(viewer, 'list'), service.serve(viewer, 'list')]);
    expect(results.filter(r => r.ad)).toHaveLength(1);
    expect((await service.list(owner))[0].deliveries).toBe(1);
    await service.setActive(owner, ad.id, false);
    await db.exec("UPDATE promotion_caps SET day = '2000-01-01'");
    expect((await service.serve(viewer, 'list')).ad).toBeNull();
    await service.setActive(owner, ad.id, true);
    expect((await service.serve(viewer, 'list')).ad?.url).toBe(input.url);
  });

  it('filters ads for ineligible surveys and limits total daily deliveries across both placements', async () => {
    const payload = promotionInput.parse({ budget: 5, headline: '調查', kind: 'survey', placement: 'both', dailyLimit: 3, surveyId });
    await expect(service.create({ ...owner, id: viewer }, payload)).rejects.toThrow();
    const ad = await service.create(owner, payload);
    await service.setActive(owner, ad.id, true);
    expect((await service.serve(viewer, 'complete')).ad).toBeNull();
    available.mockResolvedValue([{ id: surveyId }]);
    expect((await service.serve(viewer, 'complete')).ad?.surveyId).toBe(surveyId);
    expect((await service.serve(viewer, 'complete')).ad?.surveyId).toBe(surveyId);
    expect((await service.serve(viewer, 'list')).ad?.surveyId).toBe(surveyId);
    expect((await service.serve(viewer, 'complete')).ad).toBeNull();
  });

  it('protects company details, separates reviewers and prevents duplicate registration', async () => {
    expect(application.safeParse({ ...company, registration: '00000000' }).success).toBe(false);
    expect(decision.safeParse({ status: 'rejected' }).success).toBe(false);
    await expect(enterprises.queue(owner)).rejects.toThrow('管理員');
    const [verified] = await enterprises.queue(admin);
    expect(verified).toMatchObject(company);
    const stored = JSON.stringify((await db.query('SELECT * FROM promotion_enterprises')).rows);
    expect(stored).not.toContain(company.registration);
    expect(stored).not.toContain(company.contact);
    await expect(enterprises.apply(owner, company)).rejects.toThrow('已有');
    const applicant = { ...owner, id: other };
    const row = await enterprises.apply(applicant, company);
    await expect(service.create(applicant, promotionInput.parse(input))).rejects.toThrow('認證');
    await expect(enterprises.review(owner, row.id, decision.parse({ status: 'approved' }))).rejects.toThrow('管理員');
    await expect(enterprises.review(admin, row.id, decision.parse({ status: 'approved' }))).rejects.toThrow('統編');
    await enterprises.review(admin, row.id, { status: 'rejected', reason: '統編重複' });
    expect((await enterprises.account(applicant)).enterprise?.reason).toBe('統編重複');
    const retry = await enterprises.apply(applicant, { ...company, registration: '56789012' });
    expect(retry.status).toBe('pending');
    const self = await enterprises.apply(admin, { ...company, registration: '34567890' });
    await expect(enterprises.review(admin, self.id, decision.parse({ status: 'approved' }))).rejects.toThrow('自己');
    await expect(service.create(owner, promotionInput.parse({ ...input, url: 'https://example.com.evil.test' }))).rejects.toThrow('網域');
  });

  async function launch(fields = input) {
    const ad = await service.create(owner, promotionInput.parse(fields));
    await service.setActive(owner, ad.id, true);
    return ad;
  }
  const serve = async (slot: 'list' | 'complete' = 'list', id = viewer) => {
    const { ad } = await service.serve(id, slot);
    expect(ad).toBeTruthy();
    return ad!.deliveryId;
  };

  it('charges once across tabs, placements and repeated callbacks, with balanced journals', async () => {
    const ad = await launch({ ...input, placement: 'both', dailyLimit: 3 });
    const id = await serve();
    await expect(service.record(other, id, 'view')).rejects.toThrow('找不到');
    expect((await service.list(owner))[0].metrics.total.impressions).toBe(0);
    await Promise.all([service.record(viewer, id, 'view'), service.record(viewer, id, 'view')]);
    expect((await enterprises.account(owner)).balance).toBe(100);
    const next = await serve('complete');
    await Promise.all([id,id,next].map(token => service.record(viewer,token,'click')));
    const [report] = await service.list(owner);
    expect(report).toMatchObject({ id: ad.id, spent: 1, metrics: {
      total: { impressions: 2, reach: 1, clicks: 2, conversions: 0, charged: 1, cost: 1 },
      list: { clicks: 1 }, complete: { clicks: 1 },
    } });
    expect((await enterprises.account(owner)).balance).toBe(99);
    expect(await service.charges(owner)).toHaveLength(1);
    expect(await service.charges({ ...owner, id: other })).toHaveLength(0);
    expect(await service.list({ ...owner, id: other })).toHaveLength(0);
    expect((await db.query('SELECT sum(debit_amount)::int d, sum(credit_amount)::int c FROM journal_entries')).rows[0])
      .toEqual({ d: 1, c: 1 });
    await db.exec("UPDATE promotion_events SET billed_day='2000-01-01' WHERE billed_day IS NOT NULL");
    await service.record(viewer, await serve(), 'click');
    expect((await enterprises.account(owner)).balance).toBe(98);
  });

  it('cannot overspend, ignores expired deliveries and stops when the budget is exhausted', async () => {
    const ad = await launch({ ...input, dailyLimit: 3, budget: 1 });
    const stale = await serve();
    await db.exec("UPDATE promotion_events SET served_at=now()-interval '1 hour'");
    expect((await service.record(viewer, stale, 'click')).recorded).toBe(false);
    const a = await serve(), b = await serve('list', other);
    await Promise.all([service.record(viewer, a, 'click'), service.record(other, b, 'click')]);
    expect((await service.list(owner))[0]).toMatchObject({ active: false, spent: 1 });
    await expect(service.setActive(owner, ad.id, true)).rejects.toThrow('預算');
    expect((await enterprises.account(owner)).balance).toBe(99);
  });

  it('blocks activation and stale clicks on insufficient balance, pause or revocation', async () => {
    const ad = await launch();
    const token = await serve();
    await db.exec('UPDATE wallets SET points_balance=0');
    expect((await service.record(viewer, token, 'click')).recorded).toBe(false);
    await expect(service.setActive(owner, ad.id, true)).rejects.toThrow('不足');
    await db.exec('UPDATE wallets SET points_balance=3');
    await service.setActive(owner, ad.id, true);
    await service.setActive(owner, ad.id, false);
    expect((await service.record(viewer, token, 'click')).recorded).toBe(false);
    await service.setActive(owner, ad.id, true);
    await enterprises.review(admin, ad.enterpriseId, { status: 'revoked', reason: '證明過期' });
    expect((await service.record(viewer, token, 'click')).recorded).toBe(false);
    expect((await service.list(owner))[0].active).toBe(false);
    expect(await service.charges(owner)).toHaveLength(0);
    await expect(service.setActive(owner, ad.id, true)).rejects.toThrow('認證');
  });

  it('does not bill an old card for an expired or already answered survey', async () => {
    available.mockResolvedValue([{ id: surveyId }]);
    const ad = await service.create(owner, promotionInput.parse({
      kind: 'survey', headline: '即將截止', surveyId, budget: 5, placement: 'list', dailyLimit: 1,
    }));
    await service.setActive(owner, ad.id, true);
    const id = await serve();
    await db.exec("UPDATE surveys SET expires_at=now()-interval '1 minute'");
    expect((await service.record(viewer, id, 'click')).recorded).toBe(false);
    await db.exec(`UPDATE surveys SET expires_at=NULL;
      INSERT INTO survey_responses(survey_id,respondent_id,status,submitted_at)
      VALUES ('${surveyId}','${viewer}','submitted',now())`);
    expect((await service.record(viewer, id, 'click')).recorded).toBe(false);
    expect(await service.charges(owner)).toHaveLength(0);
  });

  it('attributes one approved response to its most recent click within seven days, including later appeals', async () => {
    available.mockResolvedValue([{ id: surveyId }]);
    const ids: string[] = [];
    for (const headline of ['首次','再次']) {
      const ad = await service.create(owner, promotionInput.parse({ kind:'survey', headline, surveyId, budget: 5, placement:'list', dailyLimit:1 }));
      ids.push(ad.id);
      await service.setActive(owner, ad.id, true);
      await service.record(viewer, await serve(), 'click');
    }
    await db.exec(`INSERT INTO survey_responses(survey_id,respondent_id,status,submitted_at)
      VALUES ('${surveyId}','${viewer}','pending_review',now())`);
    const totals = async () => {
      const rows = await service.list(owner);
      return ids.map(id => rows.find(r => r.id === id)?.metrics.total.conversions);
    };
    expect(await totals()).toEqual([0,0]);
    await db.exec("UPDATE survey_responses SET status='rewarded'");
    expect(await totals()).toEqual([0,1]);
    await db.exec("UPDATE survey_responses SET status='rejected'");
    expect(await totals()).toEqual([0,0]);
    await db.exec("UPDATE survey_responses SET status='submitted', submitted_at=now()+interval '8 days'");
    expect(await totals()).toEqual([0,0]);
    await db.exec("UPDATE survey_responses SET submitted_at=now()-interval '1 hour'");
    expect(await totals()).toEqual([0,0]);
  });
});

it('uses one respondent per matrix row with separate denominators and no raw text leakage', () => {
  const matrix = { rows: ['服務', '空間'], columns: ['好', '快'], multiple: true };
  const answers = [{ 服務: { 好: true, 快: true } }, { 服務: { 好: true, 快: false }, 空間: { 快: true } },
    { 空間: { 快: false } }, { 未知: 'secret' }].map(a => ({ textAnswer: JSON.stringify(a) }));
  const result = matrixStats({ matrix }, [...answers, { textAnswer: 'bad json' }]);
  expect(result.totalAnswers).toBe(2);
  expect(result.matrixRows.map(row => [row.answered, ...row.cells.map(c => c.count)])).toEqual([[2,2,1],[1,0,1]]);
  expect(JSON.stringify(result)).not.toContain('secret');
  const single = matrixStats({ matrix: { ...matrix, multiple: false } }, [{ textAnswer: '{"空間":"好"}' }]);
  expect(single.matrixRows[1].cells[0].count).toBe(1);
});

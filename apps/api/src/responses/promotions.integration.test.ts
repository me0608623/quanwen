import { describe, beforeAll, afterAll, expect, it, vi } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { FULL_SCHEMA_DDL } from '../test-helpers/pglite-ddl';
import { PROMOTIONS_DDL } from '../db/preview-promotions';
import { promotionInput, PromotionsService } from './promotions';
import { matrixStats } from './matrix-stats';

const db = new PGlite();
const owner = { id: '11111111-1111-4111-8111-111111111111', role: 'surveyor' as const };
const viewer = '22222222-2222-4222-8222-222222222222';
const surveyId = '33333333-3333-4333-8333-333333333333';
const input = { kind: 'brand', brand: '測試', headline: '品牌體驗', placement: 'list', dailyLimit: 1, url: 'https://example.com/' };
const available = vi.fn().mockResolvedValue([]);
const service = new PromotionsService(drizzle(db) as never, { getAvailableSurveys: available } as never);

describe('enterprise placements', () => {
  beforeAll(async () => {
    await db.exec(FULL_SCHEMA_DDL + '\n' + PROMOTIONS_DDL);
    await db.exec(`INSERT INTO users(id,email,role,display_name) VALUES
      ('${owner.id}','owner@example.test','surveyor','owner'), ('${viewer}','viewer@example.test','respondent','viewer');
      INSERT INTO surveys(id,surveyor_id,title,status,target_count) VALUES ('${surveyId}','${owner.id}','受眾','published',20);`);
  });
  afterAll(() => db.close());

  it('allows only specific placements, limits and safe destinations', async () => {
    for (const invalid of [{ url: 'javascript:alert(1)' }, { url: 'https://a:b@example.com' },
      { dailyLimit: 4 }, { placement: 'answer' }, { surveyId }, { active: true }]) {
      expect(promotionInput.safeParse({ ...input, ...invalid }).success).toBe(false);
    }
    await expect(service.create({ id: viewer, role: 'respondent' }, promotionInput.parse(input))).rejects.toThrow();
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
    const payload = promotionInput.parse({ brand: '測試', headline: '調查', kind: 'survey', placement: 'both', dailyLimit: 3, surveyId });
    await expect(service.create({ ...owner, id: viewer }, payload)).rejects.toThrow();
    const ad = await service.create(owner, payload);
    await service.setActive(owner, ad.id, true);
    expect((await service.serve(viewer, 'complete')).ad).toBeNull();
    available.mockResolvedValue([{ id: surveyId }]);
    expect((await service.serve(viewer, 'complete')).ad?.surveyId).toBe(surveyId);
    expect((await service.serve(viewer, 'list')).ad?.surveyId).toBe(surveyId);
    expect((await service.serve(viewer, 'complete')).ad).toBeNull();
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

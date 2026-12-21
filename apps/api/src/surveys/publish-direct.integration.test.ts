import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { eq } from 'drizzle-orm';
import * as schema from '../db/schema';
import type { AppDb } from '../db';
import type { ZaiClient } from '../ai-audit/zai.client';
import type { AiAuditService } from '../ai-audit/ai-audit.service';
import type { WalletService } from '../wallet/wallet.service';
import type { NotificationsService } from '../notifications/notifications.service';
import { FULL_SCHEMA_DDL } from '../test-helpers/pglite-ddl';
import { CreateSurveySchema } from './dto/create-survey.dto';
import { SurveysService } from './surveys.service';

const SURVEYOR = '11111111-1111-1111-1111-111111111111';
const SURVEY = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';

describe('SurveysService.publish 直接上架（integration）', () => {
  let client: PGlite;
  let db: AppDb;
  let service: SurveysService;
  let auditSurveyAsync: ReturnType<typeof vi.fn>;
  let lockSurveyBudget: ReturnType<typeof vi.fn>;

  beforeEach(async () => {
    client = new PGlite();
    await client.exec(FULL_SCHEMA_DDL);
    db = drizzle(client, { schema }) as unknown as AppDb;
    auditSurveyAsync = vi.fn().mockResolvedValue(undefined);
    lockSurveyBudget = vi.fn().mockResolvedValue(undefined);
    service = new SurveysService(
      db,
      {} as ZaiClient,
      { auditSurveyAsync } as unknown as AiAuditService,
      { lockSurveyBudget } as unknown as WalletService,
      {} as NotificationsService,
    );
    await client.exec(`
      INSERT INTO users (id, email, role, display_name)
      VALUES ('${SURVEYOR}', 'creator@example.com', 'surveyor', 'Creator');
      INSERT INTO surveys (id, surveyor_id, title, status, reward_points)
      VALUES ('${SURVEY}', '${SURVEYOR}', '直接上架測試', 'draft', 50);
      INSERT INTO survey_questions (id, survey_id, type, title)
      VALUES ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', '${SURVEY}', 'text', '意見');
    `);
  });

  afterEach(async () => client.close());

  it.each(['mutual', 'standard'])('publishes an external %s survey and queues only mutual links', async type => {
    const draft = await service.create(SURVEYOR, CreateSurveySchema.parse({
      type, title: '連結問卷', questions: [], externalUrl: 'https://example.test/form',
      estimatedMinutes: type === 'standard' ? 10 : undefined, rewardPoints: type === 'mutual' ? 30 : 0,
    }));
    await service.publish(draft.id, SURVEYOR);
    const [published] = await db.select().from(schema.surveys).where(eq(schema.surveys.id, draft.id));
    expect(published.status).toBe('published');
    expect(published.rewardPoints).toBe(0);
    const pairs = await db.select().from(schema.mutualPairs).where(eq(schema.mutualPairs.aSurveyId, draft.id));
    expect(pairs).toEqual(type === 'mutual'
      ? [expect.objectContaining({ aUserId: SURVEYOR, status: 'waiting' })] : []);
    expect(lockSurveyBudget).not.toHaveBeenCalled();
    expect(auditSurveyAsync).not.toHaveBeenCalled();
  });

  it('互惠問卷進池失敗時維持草稿，重試並重複發布只建立一筆配對', async () => {
    const form = await service.create(SURVEYOR, CreateSurveySchema.parse({
      type: 'mutual', title: '站外配對', questions: [], externalUrl: 'https://example.test/form', rewardPoints: 0,
    }));
    await client.exec("ALTER TABLE mutual_pairs ADD CONSTRAINT no_waiting CHECK (status <> 'waiting')");
    await expect(service.publish(form.id, SURVEYOR)).rejects.toThrow();
    const [draft] = await db.select().from(schema.surveys).where(eq(schema.surveys.id, form.id));
    expect(draft.status).toBe('draft');
    await client.exec('ALTER TABLE mutual_pairs DROP CONSTRAINT no_waiting');
    const calls = await Promise.allSettled([service.publish(form.id, SURVEYOR), service.publish(form.id, SURVEYOR)]);
    expect(calls.filter(r => r.status === 'fulfilled')).toHaveLength(1);
    expect(await db.select().from(schema.mutualPairs)).toHaveLength(1);
  });

  it('aiReviewEnabled=true（預設）發布即上架，不進 pending_review', async () => {
    const result = await service.publish(SURVEY, SURVEYOR);
    expect(result.message).toContain('已上架');

    const [row] = await db.select().from(schema.surveys).where(eq(schema.surveys.id, SURVEY));
    expect(row.status).toBe('published');
    expect(row.publishedAt).not.toBeNull();

    // AI 品質掃描仍要 fire（advisory），預算仍要鎖（第三引數為 tx 物件）
    expect(auditSurveyAsync).toHaveBeenCalledWith(SURVEY);
    expect(lockSurveyBudget).toHaveBeenCalledWith(SURVEYOR, SURVEY, expect.anything());
  });
});

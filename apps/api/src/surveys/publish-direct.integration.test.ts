import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PREVIEW_WALLET_DDL } from '../db/preview-wallet';
import { LIFECYCLE_DDL } from '../db/preview-lifecycle';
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
  let unlockSurveyBudget: ReturnType<typeof vi.fn>;

  beforeEach(async () => {
    client = new PGlite();
    await client.exec(FULL_SCHEMA_DDL + PREVIEW_WALLET_DDL + LIFECYCLE_DDL);
    db = drizzle(client, { schema }) as unknown as AppDb;
    auditSurveyAsync = vi.fn().mockResolvedValue(undefined);
    lockSurveyBudget = vi.fn().mockResolvedValue(undefined);
    unlockSurveyBudget = vi.fn().mockResolvedValue(undefined);
    service = new SurveysService(
      db,
      {} as ZaiClient,
      { auditSurveyAsync } as unknown as AiAuditService,
      { lockSurveyBudget, unlockSurveyBudget } as unknown as WalletService,
      { sendSurveyAutoCloseNotification: vi.fn() } as unknown as NotificationsService,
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

  it('rejects a stale editor revision before locking funds or starting an audit', async () => {
    const [confirmed] = await db.select().from(schema.surveys).where(eq(schema.surveys.id, SURVEY));
    const updatedAt = new Date(confirmed.updatedAt.getTime() + 1000);
    await db.update(schema.surveys).set({ updatedAt, targetCount: 200 }).where(eq(schema.surveys.id, SURVEY));

    await expect(service.publish(SURVEY, SURVEYOR, confirmed.updatedAt.toISOString()))
      .rejects.toMatchObject({ status: 409 });
    const [current] = await db.select().from(schema.surveys).where(eq(schema.surveys.id, SURVEY));
    expect(current).toMatchObject({ status: 'draft', targetCount: 200, publishedAt: null });
    expect(lockSurveyBudget).not.toHaveBeenCalled();
    expect(auditSurveyAsync).not.toHaveBeenCalled();

    await service.publish(SURVEY, SURVEYOR, updatedAt.toISOString());
    expect(lockSurveyBudget).toHaveBeenCalledOnce();
    expect(auditSurveyAsync).toHaveBeenCalledOnce();
  });

  it('keeps an owner-only history, rejects expired transitions and stale deletes', async () => {
    const query = client.query.bind(client);
    vi.spyOn(client, 'query').mockImplementationOnce(async (...args) => {
      const initial = await query(...args);
      await service.publish(SURVEY, SURVEYOR);
      return initial;
    });
    await expect(service.remove(SURVEY, SURVEYOR)).rejects.toMatchObject({ status: 409 });
    await service.executeCloseSurvey(SURVEY, SURVEYOR, '重查門檻', '舊排程', 'count');
    await service.executeCloseSurvey(SURVEY, SURVEYOR, '重查截止時間', '舊排程', 'time');
    await service.pauseSurvey(SURVEY, SURVEYOR);
    await client.exec("UPDATE surveys SET auto_close_at=now()-interval '1 minute'");
    await expect(service.publish(SURVEY, SURVEYOR)).rejects.toMatchObject({ status: 409 });
    await client.exec("UPDATE surveys SET auto_close_at=NULL");
    await service.publish(SURVEY, SURVEYOR);
    await client.exec("UPDATE surveys SET expires_at=now()-interval '1 minute'");
    await expect(service.pauseSurvey(SURVEY, SURVEYOR)).rejects.toMatchObject({ status: 409 });
    await service.closeSurvey(SURVEY, SURVEYOR);
    await expect(service.lifecycle(SURVEY, SURVEY)).rejects.toMatchObject({ status: 404 });
    expect((await service.lifecycle(SURVEY, SURVEYOR)).changes.map(r => r.status))
      .toEqual(['closed','published','paused','published']);
    expect(lockSurveyBudget).toHaveBeenCalledOnce();
    expect(unlockSurveyBudget).toHaveBeenCalledOnce();
  });

  it.each(['paused', 'published'] as const)('keeps a %s survey closed when close wins the status race', async status => {
    await db.update(schema.surveys).set({ status }).where(eq(schema.surveys.id, SURVEY));

    // Finish closing after the initial status read but before the pending update.
    const query = client.query.bind(client);
    vi.spyOn(client, 'query').mockImplementationOnce(async (...args) => {
      const initial = await query(...args);
      await service.closeSurvey(SURVEY, SURVEYOR);
      return initial;
    });

    const change = status === 'paused' ? service.publish(SURVEY, SURVEYOR) : service.pauseSurvey(SURVEY, SURVEYOR);
    const [result] = await Promise.allSettled([change]);
    const [row] = await db.select().from(schema.surveys).where(eq(schema.surveys.id, SURVEY));
    expect(row.status).toBe('closed');
    expect(result).toMatchObject({ status: 'rejected', reason: { status: 409 } });
    expect(unlockSurveyBudget).toHaveBeenCalledOnce();
    expect(lockSurveyBudget).not.toHaveBeenCalled();
    expect(auditSurveyAsync).not.toHaveBeenCalled();
  });

  it('a stale editor revision cannot re-list a paused survey', async () => {
    await db.update(schema.surveys).set({ status: 'paused' }).where(eq(schema.surveys.id, SURVEY));
    await expect(service.publish(SURVEY, SURVEYOR, '2020-01-01T00:00:00.000Z')).rejects.toMatchObject({ status: 409 });
    const [row] = await db.select().from(schema.surveys).where(eq(schema.surveys.id, SURVEY));
    expect(row.status).toBe('paused');
    await service.publish(SURVEY, SURVEYOR);
    const [resumed] = await db.select().from(schema.surveys).where(eq(schema.surveys.id, SURVEY));
    expect(resumed.status).toBe('published');
    await service.pauseSurvey(SURVEY, SURVEYOR);
    const [paused] = await db.select().from(schema.surveys).where(eq(schema.surveys.id, SURVEY));
    expect(paused.status).toBe('paused');
    expect(lockSurveyBudget).not.toHaveBeenCalled();
    expect(unlockSurveyBudget).not.toHaveBeenCalled();
  });

  it.each(['mutual', 'standard'])('publishes an external %s survey and queues only mutual links', async type => {
    const draft = await service.create(SURVEYOR, CreateSurveySchema.parse({
      type, title: '連結問卷', questions: [], externalUrl: 'https://example.test/form',
      estimatedMinutes: type === 'standard' ? 10 : undefined, rewardPoints: type === 'mutual' ? 30 : 0,
    }));
    await expect(service.publish(draft.id, SURVEYOR, '2020-01-01T00:00:00.000Z')).rejects.toMatchObject({ status: 409 });
    expect(await db.select().from(schema.mutualPairs)).toHaveLength(0);
    await service.publish(draft.id, SURVEYOR, draft.updatedAt.toISOString());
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

import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { eq, sql } from 'drizzle-orm';
import { expect, it, vi } from 'vitest';
import { CryptoService } from '../common/crypto.service';
import type { AppDb } from '../db';
import * as schema from '../db/schema';
import { PREVIEW_WALLET_DDL } from '../db/preview-wallet';
import { WorkQueue, WORK_QUEUE_DDL } from '../db/work-queue';
import { FULL_SCHEMA_DDL } from '../test-helpers/pglite-ddl';
import { ResponsesService } from './responses.service';

it('recovers claimed submissions, retries outages, queues only unresolved rows and respects manual decisions', async () => {
  vi.stubEnv('USE_PG_MEM', 'true');
  const client = new PGlite();
  try {
    await client.exec(FULL_SCHEMA_DDL + PREVIEW_WALLET_DDL + WORK_QUEUE_DDL + `
      CREATE TABLE response_appeals(status text, resolved_at timestamptz);
      CREATE TABLE zai_call_log(model text, prompt_key text, error_kind text, latency_ms int,
        cache_hit boolean, created_at timestamptz);
      INSERT INTO response_appeals VALUES ('approved', now()), ('dismissed', now()), ('pending', null);
      INSERT INTO zai_call_log VALUES
        ('glm-4.5-flash','quality_audit.holistic_judge',null,250,false,now()),
        ('glm-4.5-flash','quality_audit.holistic_judge','timeout',350,false,now()),
        ('glm-4.5-flash','quality_audit.holistic_judge',null,0,true,now());
    `);
    const db = drizzle(client, { schema }) as unknown as AppDb;
    const [owner, member, other, admin] = await db.insert(schema.users).values(
      (['surveyor', 'respondent', 'respondent', 'admin'] as const).map((role, i) => ({
        role, displayName: role, email: i + role + '@test.local',
      }))).returning();
    const [survey] = await db.insert(schema.surveys).values({
      title: '排程測試', surveyorId: owner.id, status: 'published', rewardPoints: 25, targetCount: 5,
    }).returning();
    const [question] = await db.insert(schema.surveyQuestions).values({
      surveyId: survey.id, type: 'text', title: '回饋', sortOrder: 0, isRequired: true,
    }).returning();
    await db.execute(sql`INSERT INTO respondent_profiles(user_id) VALUES (${member.id}), (${other.id})`);
    const queue = new WorkQueue(db);
    const audit = vi.fn();
    const noop = vi.fn().mockResolvedValue(undefined);
    const issueReward = vi.fn().mockResolvedValue({ status: 'success' });
    const grantChance = vi.fn().mockResolvedValue(undefined);
    const service = () => new ResponsesService(db,
      { evaluate: () => ({ score: 0, flags: [] }) } as never,
      { issueReward, unlockSurveyBudget: noop } as never, {} as never,
      { create: noop, sendRespondentThankYou: noop } as never, { audit } as never, { adjust: noop } as never,
      { grantChance } as never, new CryptoService(), undefined, queue, { enabled: true, finish: noop } as never);
    const writer = service();
    vi.spyOn(writer, 'drainAudits').mockResolvedValue(undefined);
    const scope = (await writer.getPublicSurvey(survey.id, member.id)).recoveryId!;
    const submit = (id: string, draftScope?: string) => writer.submitResponse(survey.id, id, {
      draft: draftScope ? { scope: draftScope, revision: null } : undefined,
      answers: [{ questionId: question.id, textAnswer: '建議' }],
    });
    await expect(submit(other.id, scope)).rejects.toMatchObject({ status: 412 });
    // A corrected concurrent request must not inherit the validation failure.
    const [invalid, valid, retry] = await Promise.allSettled([
      writer.submitResponse(survey.id, member.id, { answers: [] }),
      submit(member.id, scope),
      submit(member.id, scope),
    ]);
    expect(invalid).toMatchObject({ status: 'rejected', reason: { status: 400 } });
    const saved = [valid, retry].filter(r => r.status === 'fulfilled');
    expect(saved).toHaveLength(1);
    expect([valid, retry]).toContainEqual(expect.objectContaining({
      status: 'rejected', reason: expect.objectContaining({ status: 409 }),
    }));
    const { responseId } = saved[0].value;
    await expect(service().submitResponse(survey.id, member.id, {answers: []})).rejects.toMatchObject({status:409});
    expect((await db.execute(sql`SELECT * FROM recovery_jobs WHERE kind='audit'`)).rows).toHaveLength(1);
    expect((await db.select().from(schema.responseAnswers))).toHaveLength(1);
    const abandoned = (await queue.claim('audit'))!;
    expect(abandoned.ref).toBe(responseId);
    const beforeEdit = (await writer.getPublicSurvey(survey.id, other.id)).recoveryId!;
    await db.update(schema.surveyQuestions).set({ title: '新的回饋題' }).where(eq(schema.surveyQuestions.id, question.id));
    await expect(submit(other.id, beforeEdit)).rejects.toMatchObject({ status: 412 });
    const afterEdit = (await writer.getPublicSurvey(survey.id, other.id)).recoveryId!;
    const second = (await submit(other.id, afterEdit)).responseId;
    expect(await queue.claim('audit')).toBeUndefined();
    const expire = (id: string) => db.execute(sql`UPDATE recovery_jobs SET due_at=now()-interval '1 second'
      WHERE kind='audit' AND ref=${id}`);
    const state = async (id: string) => (await db.execute(sql`SELECT state, attempts, reason FROM recovery_jobs
      WHERE kind='audit' AND ref=${id}`)).rows[0];
    const row = async (id: string) => (await db.select().from(schema.surveyResponses)
      .where(eq(schema.surveyResponses.id, id)))[0];
    await expire(responseId);
    const unavailable = { status: 'suspicious', llmUnavailable: true, finalScore: 60 };
    audit.mockResolvedValue(unavailable);
    const worker = service();
    await Promise.all([worker.drainAudits(), service().drainAudits()]);
    await queue.finish(abandoned, 'stale');
    expect(await state(responseId)).toMatchObject({ state: 'ready', attempts: 2, reason: 'retry' });
    expect(await state(second)).toMatchObject({ state: 'ready', attempts: 1 });
    expect(await writer.queueReviews([responseId, second], admin.id)).toEqual({ queued: 0, skipped: 2 });
    expect((await row(responseId)).qualityScore).toBeNull();
    await expire(responseId);
    await worker.drainAudits();
    expect(await state(responseId)).toMatchObject({ state: 'manual', attempts: 3 });
    expect(await row(responseId)).toMatchObject({ status: 'pending_review', qualityScore: 60 });
    audit.mockRejectedValue(new Error('offline'));
    for (let i = 0; i < 2; i++) { await expire(second); await worker.drainAudits(); }
    expect(await row(second)).toMatchObject({ status: 'pending_review', qualityScore: null });
    expect((await db.select().from(schema.surveys))[0].completedCount).toBe(0);
    expect(issueReward).not.toHaveBeenCalled();
    expect(await worker.reviewOperations()).toMatchObject({
      queue: { waiting: 0, retrying: 0, manual: 2 },
      appeals: { resolved: 2, overturned: 1 },
      models: [{ calls: 2, successful: 1, latency: 300 }],
    });
    expect(await writer.queueReviews([responseId, responseId, second], admin.id)).toEqual({ queued: 2, skipped: 0 });
    // Three consecutive worker losses must not cause unbounded AI attempts.
    const beforeCrashes = audit.mock.calls.length;
    const abandonedAgain = (await queue.claim('audit'))!;
    await db.execute(sql`UPDATE recovery_jobs SET attempts=3 WHERE kind='audit' AND ref=${abandonedAgain.ref}`);
    await expire(abandonedAgain.ref);
    const sibling = abandonedAgain.ref === second ? responseId : second;
    await db.execute(sql`UPDATE recovery_jobs SET due_at=now()+interval '10 minutes' WHERE kind='audit' AND ref=${sibling}`);
    await worker.drainAudits();
    await queue.finish(abandonedAgain, 'stale');
    expect(audit).toHaveBeenCalledTimes(beforeCrashes);
    expect(await state(abandonedAgain.ref)).toMatchObject({ state: 'manual', attempts: 4 });
    expect(issueReward).not.toHaveBeenCalled();
    expect(await writer.queueReviews([abandonedAgain.ref], admin.id)).toMatchObject({queued:1});
    await expire(sibling);
    const decision = await queue.claim('audit');
    await writer.approvePendingResponse(decision!.ref);
    const calls = audit.mock.calls.length;
    expect((await worker.retryQualityAudit(decision!.ref, decision)).applied).toBe(false);
    expect(audit).toHaveBeenCalledTimes(calls);
    await queue.finish(decision!, 'unchanged');
    audit.mockResolvedValue({ status: 'passed', finalScore: 95 });
    await worker.drainAudits();
    expect(issueReward).toHaveBeenCalledTimes(2);
    expect((await db.execute(sql`SELECT * FROM recovery_jobs WHERE kind='reward'`)).rows).toHaveLength(2);
    expect(await writer.queueReviews([responseId, second], admin.id)).toEqual({ queued: 0, skipped: 2 });
    expect((await db.select().from(schema.surveys))[0].completedCount).toBe(2);
  } finally {
    vi.unstubAllEnvs();
    await client.close();
  }
}, 60000);

import type { Request } from 'express';
import { ResponsesController } from './responses.controller';
import { AiInsightsService } from '../surveys/ai-insights.service';
import { SurveysService } from '../surveys/surveys.service';
import { PREVIEW_WALLET_DDL } from '../db/preview-wallet';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/pglite';
import { PGlite } from '@electric-sql/pglite';
import type { AppDb } from '../db';
import * as schema from '../db/schema';
import { FULL_SCHEMA_DDL } from '../test-helpers/pglite-ddl';
import { ResponsesService } from './responses.service';
import type { AntiCheatService } from './anti-cheat.service';
import type { WalletService } from '../wallet/wallet.service';
import type { CouponsService } from '../wallet/coupons.service';
import type { NotificationsService } from '../notifications/notifications.service';
import type { QualityAuditService } from './quality-audit.service';
import type { ReputationService } from './reputation.service';
import type { SpinService } from '../spin/spin.service';
import { CryptoService, ENCRYPTED_ANSWER_PLACEHOLDER } from '../common/crypto.service';

const RESPONDENT_ID = '11111111-1111-1111-1111-111111111111';
const SURVEYOR_ID = '22222222-2222-2222-2222-222222222222';
const SURVEY_ID = '33333333-3333-3333-3333-333333333333';
const QUESTION_ID = '44444444-4444-4444-4444-444444444444';

describe('ResponsesService.submitResponse pending_review gate', () => {
  let client: PGlite;
  let db: ReturnType<typeof drizzle<typeof schema>>;
  let service: ResponsesService;
  const issueReward = vi.fn(async () => undefined);
  const createNotification = vi.fn(async () => undefined);
  const sendRespondentThankYou = vi.fn(async () => undefined);

  beforeAll(async () => {
    client = new PGlite();
    await client.exec(FULL_SCHEMA_DDL + PREVIEW_WALLET_DDL);

    await client.exec(`
      INSERT INTO users (id, email, role, display_name)
      VALUES
        ('${RESPONDENT_ID}', 'respondent@test.local', 'respondent', 'Respondent'),
        ('${SURVEYOR_ID}', 'surveyor@test.local', 'surveyor', 'Surveyor');

      INSERT INTO respondent_profiles (user_id,reputation_score) VALUES ('${RESPONDENT_ID}',70);

      INSERT INTO surveys (id, surveyor_id, title, status, reward_points, target_count, completed_count, published_at)
      VALUES ('${SURVEY_ID}', '${SURVEYOR_ID}', 'Test Survey', 'published', 100, 10, 0, NOW());

      INSERT INTO survey_questions (id, survey_id, type, title, sort_order, is_required)
      VALUES ('${QUESTION_ID}', '${SURVEY_ID}', 'text', 'Open text question', 0, true);
    `);

    db = drizzle(client, { schema });
    const antiCheat = {
      evaluate: () => ({ score: 10, flags: [] }),
    } as unknown as AntiCheatService;
    const wallet = { issueReward, unlockSurveyBudget: vi.fn(async () => undefined) } as unknown as WalletService;
    const notifications = {
      create: createNotification,
      sendRespondentThankYou,
    } as unknown as NotificationsService;
    const qualityAudit = {
      audit: async () => ({
        behaviorScore: 60,
        signalScores: {
          timing: 60,
          attentionCheck: null,
          reverseConsistency: null,
          textQuality: 60,
          choicePattern: 60,
        },
        llmScore: null,
        llmReasoning: null,
        llmEvidence: [],
        finalScore: 60,
        status: 'suspicious',
        flags: [],
      }),
    } as unknown as QualityAuditService;
    const reputation = { adjust: async () => undefined } as unknown as ReputationService;
    const spin = { grantChance: async () => undefined } as unknown as SpinService;

    service = new ResponsesService(
      db as unknown as AppDb,
      antiCheat,
      wallet,
      { issueForResponse: async () => undefined } as unknown as CouponsService,
      notifications,
      qualityAudit,
      reputation,
      spin,
      new CryptoService(),
    );
  });

  afterAll(async () => {
    await client?.close();
  });

  it('enforces the high reward floor on direct links and submission', async () => {
    await client.query('UPDATE respondent_profiles SET reputation_score=69 WHERE user_id=$1',[RESPONDENT_ID]);
    try {
      await expect(service.getPublicSurvey(SURVEY_ID,RESPONDENT_ID)).rejects.toThrow('信譽');
      await expect(service.submitResponse(SURVEY_ID,RESPONDENT_ID,{answers:[]})).rejects.toThrow('信譽');
    } finally {
      await client.query('UPDATE respondent_profiles SET reputation_score=70 WHERE user_id=$1',[RESPONDENT_ID]);
    }
  });

  it('marks response as pending_review when openText length > 10 and does not issue reward', async () => {
    const result = await service.submitResponse(SURVEY_ID, RESPONDENT_ID, {
      answers: [
        {
          questionId: QUESTION_ID,
          textAnswer: 'this answer has more than ten chars',
        },
      ],
    });

    expect(result.flagged).toBe(true);
    expect(result.message).toContain('品質審核');
    expect(result.message).not.toContain('人工複核');
    expect(issueReward).not.toHaveBeenCalled();

    const rows = await db.select().from(schema.surveyResponses);
    expect(rows).toHaveLength(1);
    expect(rows[0].status).toBe('pending_review');
  });

  it('stores optional fingerprintId without applying any blocking logic', async () => {
    const secondRespondentId = '11111111-1111-1111-1111-111111111112';
    const secondSurveyId = '33333333-3333-3333-3333-333333333334';
    const secondQuestionId = '44444444-4444-4444-4444-444444444445';

    await client.exec(`
      INSERT INTO users (id, email, role, display_name)
      VALUES ('${secondRespondentId}', 'respondent2@test.local', 'respondent', 'Respondent 2');
      INSERT INTO respondent_profiles (user_id,reputation_score) VALUES ('${secondRespondentId}',70);
      INSERT INTO surveys (id, surveyor_id, title, status, reward_points, target_count, completed_count, published_at)
      VALUES ('${secondSurveyId}', '${SURVEYOR_ID}', 'Fingerprint Survey', 'published', 100, 10, 0, NOW());
      INSERT INTO survey_questions (id, survey_id, type, title, sort_order, is_required)
      VALUES ('${secondQuestionId}', '${secondSurveyId}', 'text', 'Fingerprint question', 0, true);
    `);

    await service.submitResponse(secondSurveyId, secondRespondentId, {
      answers: [{ questionId: secondQuestionId, textAnswer: 'short' }],
      fingerprintId: 'visitor_abc123',
    });

    const inserted = await db
      .select({ fingerprintId: schema.surveyResponses.fingerprintId, status: schema.surveyResponses.status })
      .from(schema.surveyResponses)
      .where(eq(schema.surveyResponses.surveyId, secondSurveyId));

    expect(inserted).toHaveLength(1);
    expect(inserted[0].fingerprintId).toBe('visitor_abc123');
  });

  it('holds a second account on a rewarded survey for review even after a high score', async () => {
    const [survey] = await db.insert(schema.surveys).values({
      title: 'Same browser', surveyorId: SURVEYOR_ID, status: 'published', rewardPoints: 10, targetCount: 5,
    }).returning();
    const [other] = await db.insert(schema.users).values({
      role: 'respondent', displayName: 'Other', email: 'shared@test.local',
    }).returning();
    const [q] = await db.insert(schema.surveyQuestions).values({
      surveyId: survey.id, type: 'text', title: '測試', sortOrder: 0,
    }).returning();
    const submit = (id: string) => service.submitResponse(survey.id, id, {
      answers: [{ questionId: q.id, textAnswer: 'OK' }], fingerprintId: 'visitor_abc123',
    });
    await expect(submit(SURVEYOR_ID)).rejects.toThrow('發卷人');
    const audit = (service as unknown as { qualityAudit: QualityAuditService }).qualityAudit;
    const good = { ...await audit.audit('mock', { fillDurationSeconds: 10 }), finalScore: 98, status: 'passed' as const };
    const spy = vi.spyOn(audit, 'audit').mockResolvedValue(good);
    try {
      const results = await Promise.all([submit(RESPONDENT_ID), submit(other.id)]);
      const held = results.filter(r => r.flagged);
      expect(held).toHaveLength(1);
      expect(held[0].message).toContain('人工複核');
      await vi.waitFor(async () => {
        const rows = await db.select().from(schema.surveyResponses).where(eq(schema.surveyResponses.surveyId, survey.id));
        expect(rows.every(row => row.qualityScore === 98)).toBe(true);
      });
      await service.retryQualityAudit(held[0].responseId);
      const [row] = await db.select().from(schema.surveyResponses).where(eq(schema.surveyResponses.id, held[0].responseId));
      expect(row.status).toBe('pending_review');
      expect(row.suspiciousFlags).toContainEqual(expect.stringContaining('相同瀏覽器'));
      expect(issueReward).not.toHaveBeenCalledWith(expect.objectContaining({ responseId: held[0].responseId }));
    } finally { spy.mockRestore(); }
  });

  it('互惠只能透過配對填答與解鎖，不能從一般連結、報表或獎勵流程繞過', async () => {
    const [survey] = await db.insert(schema.surveys).values({
      surveyorId: SURVEYOR_ID, title: '互惠', type: 'mutual', status: 'published', targetCount: 1,
    }).returning();
    await expect(service.getPublicSurvey(survey.id, RESPONDENT_ID)).rejects.toThrow(/問卷不存在/);
    await expect(service.submitPublicResponse(survey.id, { answers: [] }, 'test-guest')).rejects.toThrow(/問卷不存在/);
    await expect(service.submitResponse(survey.id, RESPONDENT_ID, { answers: [] })).rejects.toThrow(/問卷不存在/);
    await expect(service.getSurveyStats(survey.id, SURVEYOR_ID)).rejects.toThrow(/問卷不存在/);
    await expect(service.exportSurveyResponsesCsv(survey.id, SURVEYOR_ID)).rejects.toThrow(/問卷不存在/);
    await expect(service.exportSurveyResponsesJson(survey.id, SURVEYOR_ID)).rejects.toThrow(/問卷不存在/);
    const [pending] = await db.insert(schema.surveyResponses).values({
      surveyId: survey.id, respondentId: RESPONDENT_ID, status: 'pending_review',
    }).returning();
    await expect(service.approvePendingResponse(pending.id)).rejects.toThrow(/填答不存在/);
    await expect(service.retryQualityAudit(pending.id)).rejects.toThrow(/填答不存在/);
  });

  it('rejects anonymous public submission for lottery surveys so draw notifications remain deliverable', async () => {
    const lotterySurveyId = '33333333-3333-3333-3333-333333333335';
    await client.exec(`
      INSERT INTO surveys (id, surveyor_id, title, status, reward_mode, lottery_prize, lottery_winner_count, lottery_draw_mode, target_count, completed_count, published_at)
      VALUES ('${lotterySurveyId}', '${SURVEYOR_ID}', 'Lottery Survey', 'published', 'lottery', '餐券', 1, 'when_full', 10, 0, NOW());
    `);

    await expect(service.submitPublicResponse(lotterySurveyId, { answers: [] }, 'anon-token'))
      .rejects.toThrow('抽獎問卷請登入後填答，以便接收開獎通知');
  });

  it('describes pending lottery review as eligibility review, not fixed reward payout', async () => {
    const lotterySurveyId = '33333333-3333-3333-3333-333333333356';
    const lotteryQuestionId = '44444444-4444-4444-4444-444444444466';
    const lotteryRespondentId = '11111111-1111-1111-1111-111111111136';
    await client.exec(`
      INSERT INTO users (id, email, role, display_name)
      VALUES ('${lotteryRespondentId}', 'lottery-pending-copy@test.local', 'respondent', 'Lottery Pending Copy');
      INSERT INTO respondent_profiles (user_id) VALUES ('${lotteryRespondentId}');
      INSERT INTO surveys (
        id, surveyor_id, title, status, reward_mode, lottery_prize,
        lottery_winner_count, lottery_draw_mode, target_count, completed_count,
        published_at, lottery_terms_accepted_at
      )
      VALUES (
        '${lotterySurveyId}', '${SURVEYOR_ID}', 'Lottery Pending Copy Survey', 'published',
        'lottery', '餐券', 1, 'manual', 10, 0, NOW(), NOW()
      );
      INSERT INTO survey_questions (id, survey_id, type, title, sort_order, is_required)
      VALUES ('${lotteryQuestionId}', '${lotterySurveyId}', 'text', 'Lottery pending copy question', 0, true);
    `);

    const result = await service.submitResponse(lotterySurveyId, lotteryRespondentId, {
      answers: [{ questionId: lotteryQuestionId, textAnswer: '這是一段需要人工複核的抽獎填答內容' }],
    });

    expect(result.message).toContain('抽獎資格');
    expect(result.message).not.toContain('發放獎勵');
  });

  it('marks rewarded responses as already submitted in public survey details', async () => {
    const rewardedSurveyId = '33333333-3333-3333-3333-333333333350';
    const rewardedRespondentId = '11111111-1111-1111-1111-111111111130';
    await client.exec(`
      INSERT INTO users (id, email, role, display_name)
      VALUES ('${rewardedRespondentId}', 'rewarded-detail@test.local', 'respondent', 'Rewarded Detail');
      INSERT INTO surveys (id, surveyor_id, title, status, target_count, completed_count, published_at)
      VALUES ('${rewardedSurveyId}', '${SURVEYOR_ID}', 'Rewarded Detail Survey', 'published', 10, 1, NOW());
      INSERT INTO survey_responses (survey_id, respondent_id, status, submitted_at)
      VALUES ('${rewardedSurveyId}', '${rewardedRespondentId}', 'rewarded', NOW());
    `);

    const detail = await service.getPublicSurvey(rewardedSurveyId, rewardedRespondentId);
    expect(detail.alreadySubmitted).toBe(true);
  });

  it('recovers the last receipt after closure only for its owner and blocks a replay', async () => {
    const [form] = await db.insert(schema.surveys).values({
      title: '最後名額', surveyorId: SURVEYOR_ID, status: 'closed', targetCount: 1, completedCount: 1, rewardPoints: 50,
    }).returning();
    await db.insert(schema.surveyResponses).values({
      surveyId: form.id, respondentId: RESPONDENT_ID, status: 'rewarded',
    });
    expect(await service.getPublicSurvey(form.id, RESPONDENT_ID)).toMatchObject({ alreadySubmitted: true, questions: [] });
    await expect(service.getPublicSurvey(form.id, SURVEYOR_ID)).rejects.toThrow('問卷不存在');
    await expect(service.submitResponse(form.id, RESPONDENT_ID, { answers: [] })).rejects.toMatchObject({ status: 409 });
  });

  it('isolates recovery across identities and revisions, and blocks internal rewards for external forms', async () => {
    const [form] = await db.insert(schema.surveys).values({
      title: '續答', surveyorId: SURVEYOR_ID, status: 'published', targetCount: 2, rewardPoints: 50,
    }).returning();
    const [q] = await db.insert(schema.surveyQuestions).values({
      surveyId: form.id, type: 'text', title: '飲品', sortOrder: 0,
    }).returning();
    const load = async () => (await service.getPublicSurvey(form.id, RESPONDENT_ID)).recoveryId;
    const scope = await load();
    expect(scope).toMatch(/^[0-9a-f]{64}$/);
    expect(await load()).toBe(scope);
    expect((await service.getPublicSurvey(form.id, undefined, 'anon')).recoveryId).not.toBe(scope);
    await db.update(schema.surveyQuestions).set({ title: '點心' }).where(eq(schema.surveyQuestions.id, q.id));
    expect(await load()).not.toBe(scope);
    const [target] = await db.insert(schema.surveyQuestions).values({
      surveyId:form.id, type:'text', title:'補充',sortOrder:10,
    }).returning();
    const withoutRules = await load();
    await db.insert(schema.surveyLogicRules).values({
      surveyId:form.id,triggerQuestionId:q.id,targetQuestionId:target.id,condition:'is_empty',action:'hide',
    });
    expect(await load()).not.toBe(withoutRules);
    await db.update(schema.surveys).set({ externalUrl: 'https://example.com/form' }).where(eq(schema.surveys.id, form.id));
    await expect(service.submitResponse(form.id, RESPONDENT_ID, {
      answers: [{ questionId: q.id, textAnswer: '測試' }],
    })).rejects.toThrow('外部問卷');
    expect(await db.select().from(schema.surveyResponses).where(eq(schema.surveyResponses.surveyId, form.id))).toHaveLength(0);
  });

  it('atomically reserves the last quota slot when two respondents submit together', async () => {
    const quotaSurveyId = '33333333-3333-3333-3333-333333333336';
    const quotaQuestionId = '44444444-4444-4444-4444-444444444446';
    const firstRespondentId = '11111111-1111-1111-1111-111111111113';
    const secondRespondentId = '11111111-1111-1111-1111-111111111114';
    await client.exec(`
      INSERT INTO users (id, email, role, display_name)
      VALUES
        ('${firstRespondentId}', 'quota1@test.local', 'respondent', 'Quota 1'),
        ('${secondRespondentId}', 'quota2@test.local', 'respondent', 'Quota 2');
      INSERT INTO respondent_profiles (user_id)
      VALUES ('${firstRespondentId}'), ('${secondRespondentId}');
      INSERT INTO surveys (id, surveyor_id, title, status, reward_points, target_count, completed_count, published_at)
      VALUES ('${quotaSurveyId}', '${SURVEYOR_ID}', 'Quota Survey', 'published', 0, 1, 0, NOW());
      INSERT INTO survey_questions (id, survey_id, type, title, sort_order, is_required)
      VALUES ('${quotaQuestionId}', '${quotaSurveyId}', 'text', 'Quota question', 0, true);
    `);

    const submissions = await Promise.allSettled([
      service.submitResponse(quotaSurveyId, firstRespondentId, {
        answers: [{ questionId: quotaQuestionId, textAnswer: 'ok' }],
      }),
      service.submitResponse(quotaSurveyId, secondRespondentId, {
        answers: [{ questionId: quotaQuestionId, textAnswer: 'ok' }],
      }),
    ]);
    const [survey] = await db
      .select()
      .from(schema.surveys)
      .where(eq(schema.surveys.id, quotaSurveyId));
    const responses = await db
      .select()
      .from(schema.surveyResponses)
      .where(eq(schema.surveyResponses.surveyId, quotaSurveyId));

    expect(submissions.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    expect(submissions.filter((result) => result.status === 'rejected')).toHaveLength(1);
    expect(survey.completedCount).toBe(1);
    expect(survey.status).toBe('closed');
    expect(responses).toHaveLength(1);
    const answers = await db.select().from(schema.responseAnswers)
      .where(eq(schema.responseAnswers.surveyId, quotaSurveyId));
    expect(answers.map(a => a.responseId)).toEqual([responses[0].id]);
  });

  it('releases a lottery quota slot when quality audit downgrades the response', async () => {
    const lotterySurveyId = '33333333-3333-3333-3333-333333333337';
    const lotteryQuestionId = '44444444-4444-4444-4444-444444444447';
    const lotteryRespondentId = '11111111-1111-1111-1111-111111111115';
    await client.exec(`
      INSERT INTO users (id, email, role, display_name)
      VALUES ('${lotteryRespondentId}', 'lottery-audit@test.local', 'respondent', 'Lottery Audit');
      INSERT INTO respondent_profiles (user_id) VALUES ('${lotteryRespondentId}');
      INSERT INTO surveys (
        id, surveyor_id, title, status, reward_mode, lottery_prize,
        lottery_winner_count, lottery_draw_mode, reward_points, target_count,
        completed_count, published_at, lottery_terms_accepted_at
      )
      VALUES (
        '${lotterySurveyId}', '${SURVEYOR_ID}', 'Lottery Audit Survey', 'published',
        'lottery', '餐券', 1, 'when_full', 0, 1, 0, NOW(), NOW()
      );
      INSERT INTO survey_questions (id, survey_id, type, title, sort_order, is_required)
      VALUES ('${lotteryQuestionId}', '${lotterySurveyId}', 'text', 'Lottery audit question', 0, true);
    `);

    await service.submitResponse(lotterySurveyId, lotteryRespondentId, {
      answers: [{ questionId: lotteryQuestionId, textAnswer: 'ok' }],
    });

    await vi.waitFor(async () => {
      const [survey] = await db
        .select()
        .from(schema.surveys)
        .where(eq(schema.surveys.id, lotterySurveyId));
      expect(survey.completedCount).toBe(0);
      expect(survey.status).toBe('published');
    });
    const [response] = await db
      .select()
      .from(schema.surveyResponses)
      .where(eq(schema.surveyResponses.surveyId, lotterySurveyId));
    expect(response.status).toBe('pending_review');
  });

  it('releases a fixed-reward quota slot and does not pay before quality audit passes', async () => {
    const fixedSurveyId = '33333333-3333-3333-3333-333333333348';
    const fixedQuestionId = '44444444-4444-4444-4444-444444444458';
    const fixedRespondentId = '11111111-1111-1111-1111-111111111128';
    await client.exec(`
      INSERT INTO users (id, email, role, display_name)
      VALUES ('${fixedRespondentId}', 'fixed-audit@test.local', 'respondent', 'Fixed Audit');
      INSERT INTO respondent_profiles (user_id) VALUES ('${fixedRespondentId}');
      INSERT INTO surveys (id, surveyor_id, title, status, reward_points, target_count, completed_count, published_at)
      VALUES ('${fixedSurveyId}', '${SURVEYOR_ID}', 'Fixed Audit Survey', 'published', 80, 1, 0, NOW());
      INSERT INTO survey_questions (id, survey_id, type, title, sort_order, is_required)
      VALUES ('${fixedQuestionId}', '${fixedSurveyId}', 'text', 'Fixed audit question', 0, true);
    `);
    issueReward.mockClear();
    createNotification.mockClear();
    sendRespondentThankYou.mockClear();

    await service.submitResponse(fixedSurveyId, fixedRespondentId, {
      answers: [{ questionId: fixedQuestionId, textAnswer: 'ok' }],
    });

    await vi.waitFor(async () => {
      const [survey] = await db.select().from(schema.surveys).where(eq(schema.surveys.id, fixedSurveyId));
      const [response] = await db.select().from(schema.surveyResponses).where(eq(schema.surveyResponses.surveyId, fixedSurveyId));
      expect(survey.completedCount).toBe(0);
      expect(survey.status).toBe('published');
      expect(response.status).toBe('pending_review');
    });
    expect(issueReward).not.toHaveBeenCalled();
  });

  it('reserves quota and issues rewards when async quality audit promotes a pending response', async () => {
    const passedSurveyId = '33333333-3333-3333-3333-333333333349';
    const passedQuestionId = '44444444-4444-4444-4444-444444444459';
    const passedRespondentId = '11111111-1111-1111-1111-111111111129';
    await client.exec(`
      INSERT INTO users (id, email, role, display_name)
      VALUES ('${passedRespondentId}', 'passed-audit@test.local', 'respondent', 'Passed Audit');
      INSERT INTO respondent_profiles (user_id) VALUES ('${passedRespondentId}');
      INSERT INTO surveys (id, surveyor_id, title, status, reward_points, target_count, completed_count, published_at)
      VALUES ('${passedSurveyId}', '${SURVEYOR_ID}', 'Passed Audit Survey', 'published', 25, 1, 0, NOW());
      INSERT INTO survey_questions (id, survey_id, type, title, sort_order, is_required)
      VALUES ('${passedQuestionId}', '${passedSurveyId}', 'text', 'Passed audit question', 0, true);
    `);
    const qualityAudit = (service as unknown as { qualityAudit: QualityAuditService }).qualityAudit;
    const originalAudit = qualityAudit.audit.bind(qualityAudit);
    issueReward.mockClear();
    qualityAudit.audit = vi.fn(async () => ({
      behaviorScore: 95,
      signalScores: {
        timing: 95,
        attentionCheck: null,
        reverseConsistency: null,
        textQuality: 95,
        choicePattern: 95,
      },
      llmScore: null,
      llmReasoning: null,
      llmEvidence: [],
      finalScore: 95,
      status: 'passed' as const,
      flags: [],
    }));

    try {
      const result = await service.submitResponse(passedSurveyId, passedRespondentId, {
        answers: [{ questionId: passedQuestionId, textAnswer: 'this answer must pass the async review' }],
      });
      expect(result.flagged).toBe(true);

      await vi.waitFor(async () => {
        const [survey] = await db.select().from(schema.surveys).where(eq(schema.surveys.id, passedSurveyId));
        const [response] = await db.select().from(schema.surveyResponses).where(eq(schema.surveyResponses.surveyId, passedSurveyId));
        expect(survey.completedCount).toBe(1);
        expect(survey.status).toBe('closed');
        expect(response.status).toBe('submitted');
        expect(issueReward).toHaveBeenCalledWith(expect.objectContaining({
          surveyId: passedSurveyId,
          respondentId: passedRespondentId,
          rewardAmount: 25,
        }));
      });
    } finally {
      qualityAudit.audit = originalAudit;
    }
  });

  it.each([
    { identity: 'signed-in user', targetCount: 10 },
    { identity: 'signed-in user', targetCount: 1 },
    { identity: 'first-time guest', targetCount: 10 },
  ])('returns one success and one 409 for concurrent submissions by a $identity with $targetCount slots', async ({ identity, targetCount }) => {
    const [survey] = await db.insert(schema.surveys).values({
      title: 'Concurrent submissions', surveyorId: SURVEYOR_ID, status: 'published', targetCount, rewardPoints: 0,
    }).returning();
    const [question] = await db.insert(schema.surveyQuestions).values({
      surveyId: survey.id, type: 'text', title: '飲品', sortOrder: 0,
    }).returning();
    const dto = { answers: [{ questionId: question.id, textAnswer: '紅茶' }] };
    const submit = () => identity === 'signed-in user'
      ? service.submitResponse(survey.id, RESPONDENT_ID, dto)
      : service.submitPublicResponse(survey.id, dto, 'concurrent-guest');

    const results = await Promise.allSettled([submit(), submit()]);
    // The mock audit moves the only accepted submission into review and releases its slot.
    await vi.waitFor(async () => {
      const rows = await db.select({
        status: schema.surveyResponses.status, count: schema.surveys.completedCount,
      }).from(schema.surveyResponses)
        .innerJoin(schema.surveys, eq(schema.surveyResponses.surveyId, schema.surveys.id))
        .where(eq(schema.surveyResponses.surveyId, survey.id));
      expect(rows).toEqual([{ status: 'pending_review', count: 0 }]);
    });
    const answers = await db.select().from(schema.responseAnswers).where(eq(schema.responseAnswers.surveyId, survey.id));
    expect(answers).toHaveLength(1);
    expect(results.filter(r => r.status === 'fulfilled')).toHaveLength(1);
    const failure = results.find(r => r.status === 'rejected');
    expect(failure?.reason.getStatus?.()).toBe(409);
  });

  it('counts approved public responses without granting coins to an inaccessible guest wallet', async () => {
    const [survey] = await db.insert(schema.surveys).values({
      title: 'Guest survey', surveyorId: SURVEYOR_ID, status: 'published', rewardPoints: 10, targetCount: 2,
    }).returning();
    const [question] = await db.insert(schema.surveyQuestions).values({
      surveyId: survey.id, type: 'text', title: '飲品', sortOrder: 0,
    }).returning();
    const result = await service.submitPublicResponse(survey.id, {
      answers: [{ questionId: question.id, textAnswer: '拿鐵' }],
    }, 'guest-coins');
    expect(result.message).toContain('訪客填答不發放獎勵');
    await vi.waitFor(async () => {
      const [row] = await db.select().from(schema.surveyResponses).where(eq(schema.surveyResponses.id, result.responseId));
      expect(row.status).toBe('pending_review');
    });
    await service.approvePendingResponse(result.responseId);
    const [updated] = await db.select().from(schema.surveys).where(eq(schema.surveys.id, survey.id));
    expect(updated.completedCount).toBe(1);
    expect(issueReward).not.toHaveBeenCalledWith(expect.objectContaining({ responseId: result.responseId }));
  });

  it('binds a public timer to the anonymous session and permits a normal duration', async () => {
    const [survey] = await db.insert(schema.surveys).values({
      title: 'Anonymous timing', surveyorId: SURVEYOR_ID, status: 'published',
      estimatedMinutes: 3, rewardPoints: 0, targetCount: 10,
    }).returning();
    const [question] = await db.insert(schema.surveyQuestions).values({
      surveyId: survey.id, type: 'text', title: '飲品', sortOrder: 0,
    }).returning();
    const token = 'anonymous-time-test';
    const earlier = vi.spyOn(Date, 'now').mockReturnValue(Date.now() - 65000);
    const detail = await service.getPublicSurvey(survey.id, undefined, token).finally(() => earlier.mockRestore());
    const result = await service.submitPublicResponse(survey.id, {
      startToken: detail.startToken, answers: [{ questionId: question.id, textAnswer: '拿鐵' }],
    }, token);
    expect(result.flagged).toBe(false);
    const [row] = await db.select().from(schema.surveyResponses).where(eq(schema.surveyResponses.id, result.responseId));
    expect(result.message).not.toContain('獎勵');
    expect(row.fillDurationSeconds).toBeGreaterThanOrEqual(65);
    expect(row.suspiciousFlags).toBeNull();
    expect((await service.getPublicSurvey(survey.id, undefined, token)).alreadySubmitted).toBe(true);
  });

  it('returns only display fields for checks and retains the stored key for scoring', async () => {
    const [survey] = await db.insert(schema.surveys).values({
      title: 'Check', surveyorId: SURVEYOR_ID, status: 'published', targetCount: 10,
    }).returning();
    const config = { isAttentionCheck: true, correctValue: '二樓', kind: 'situational', shuffleOption: 'none' };
    await db.insert(schema.surveyQuestions).values({
      surveyId: survey.id, type: 'single_choice', title: '活動地點', sortOrder: 0, config,
    });
    const detail = await service.getPublicSurvey(survey.id);
    expect(detail.questions[0].config).toEqual({ shuffleOption: 'none' });
    const [saved] = await db.select().from(schema.surveyQuestions).where(eq(schema.surveyQuestions.surveyId, survey.id));
    expect(saved.config).toEqual(config);
  });

  it('keeps a fast, high-scoring response pending and validates multi-select limits', async () => {
    const [survey] = await db.insert(schema.surveys).values({
      title: 'Timed choices', surveyorId: SURVEYOR_ID, status: 'published',
      estimatedMinutes: 6, rewardPoints: 5, targetCount: 10,
    }).returning();
    const [question] = await db.insert(schema.surveyQuestions).values({
      surveyId: survey.id, type: 'multiple_choice', title: '選兩項', sortOrder: 0,
      config: { minSelectedChoices: 2, maxSelectedChoices: 2 },
    }).returning();
    const choices = await db.insert(schema.questionOptions).values(['A', 'B', 'C'].map((label, sortOrder) =>
      ({ questionId: question.id, label, sortOrder }))).returning();
    const { startToken } = await service.getPublicSurvey(survey.id, RESPONDENT_ID);
    const submit = (count: number) => service.submitResponse(survey.id, RESPONDENT_ID, {
      startToken, startedAt: '2020-01-01T00:00:00.000Z',
      answers: [{ questionId: question.id, selectedOptionIds: choices.slice(0, count).map(c => c.id) }],
    });
    await expect(submit(1)).rejects.toThrow('至少');
    await expect(submit(3)).rejects.toThrow('最多');
    const audit = (service as unknown as { qualityAudit: QualityAuditService }).qualityAudit;
    const good = { ...await audit.audit('mock', { fillDurationSeconds: 10 }), finalScore: 95, status: 'passed' as const };
    const spy = vi.spyOn(audit, 'audit').mockResolvedValue(good);
    issueReward.mockClear();
    try {
      const result = await submit(2);
      expect(result.flagged).toBe(true);
      expect(result.message).toContain('正在進行人工複核');
      await vi.waitFor(async () => {
        const [row] = await db.select().from(schema.surveyResponses).where(eq(schema.surveyResponses.id, result.responseId));
        expect(row.qualityScore).toBe(95);
        expect(row.status).toBe('pending_review');
        expect(row.suspiciousFlags).toContainEqual(expect.stringContaining('低於 120 秒'));
      });
      await service.retryQualityAudit(result.responseId);
      const [after] = await db.select().from(schema.surveys).where(eq(schema.surveys.id, survey.id));
      expect(after.completedCount).toBe(0);
      expect(issueReward).not.toHaveBeenCalled();
    } finally {
      spy.mockRestore();
    }
  });

  it('allows only one manual approval to restore quota and rewards for a pending response', async () => {
    const manualSurveyId = '33333333-3333-3333-3333-333333333351';
    const manualQuestionId = '44444444-4444-4444-4444-444444444461';
    const manualRespondentId = '11111111-1111-1111-1111-111111111131';
    await client.exec(`
      INSERT INTO users (id, email, role, display_name)
      VALUES ('${manualRespondentId}', 'manual-approval@test.local', 'respondent', 'Manual Approval');
      INSERT INTO respondent_profiles (user_id) VALUES ('${manualRespondentId}');
      INSERT INTO surveys (id, surveyor_id, title, status, reward_points, target_count, completed_count, published_at)
      VALUES ('${manualSurveyId}', '${SURVEYOR_ID}', 'Manual Approval Survey', 'published', 45, 1, 0, NOW());
      INSERT INTO survey_questions (id, survey_id, type, title, sort_order, is_required)
      VALUES ('${manualQuestionId}', '${manualSurveyId}', 'text', 'Manual approval question', 0, true);
    `);
    issueReward.mockClear();

    await service.submitResponse(manualSurveyId, manualRespondentId, {
      answers: [{ questionId: manualQuestionId, textAnswer: 'ok' }],
    });
    await vi.waitFor(async () => {
      const [response] = await db.select().from(schema.surveyResponses).where(eq(schema.surveyResponses.surveyId, manualSurveyId));
      expect(response.status).toBe('pending_review');
    });

    const [pending] = await db.select().from(schema.surveyResponses).where(eq(schema.surveyResponses.surveyId, manualSurveyId));
    const attempts = await Promise.allSettled([
      service.approvePendingResponse(pending.id),
      service.approvePendingResponse(pending.id),
    ]);
    const [survey] = await db.select().from(schema.surveys).where(eq(schema.surveys.id, manualSurveyId));
    const [response] = await db.select().from(schema.surveyResponses).where(eq(schema.surveyResponses.surveyId, manualSurveyId));
    expect(attempts.filter((attempt) => attempt.status === 'fulfilled')).toHaveLength(1);
    expect(attempts.filter((attempt) => attempt.status === 'rejected')).toHaveLength(1);
    expect(survey.completedCount).toBe(1);
    expect(survey.status).toBe('closed');
    expect(response.status).toBe('submitted');
    expect(issueReward).toHaveBeenCalledTimes(1);
  });

  it('allows manual approval to restore lottery eligibility after an early close', async () => {
    const closedSurveyId = '33333333-3333-3333-3333-333333333352';
    const closedRespondentId = '11111111-1111-1111-1111-111111111132';
    await client.exec(`
      INSERT INTO users (id, email, role, display_name)
      VALUES ('${closedRespondentId}', 'closed-lottery-approval@test.local', 'respondent', 'Closed Lottery Approval');
      INSERT INTO respondent_profiles (user_id) VALUES ('${closedRespondentId}');
      INSERT INTO surveys (
        id, surveyor_id, title, status, reward_mode, lottery_prize,
        lottery_winner_count, lottery_draw_mode, target_count, completed_count,
        lottery_terms_accepted_at
      )
      VALUES (
        '${closedSurveyId}', '${SURVEYOR_ID}', 'Closed Lottery Approval Survey', 'closed',
        'lottery', '餐券', 1, 'manual', 2, 1, NOW()
      );
      INSERT INTO survey_responses (survey_id, respondent_id, status, submitted_at)
      VALUES ('${closedSurveyId}', '${closedRespondentId}', 'pending_review', NOW());
    `);
    const [pending] = await db.select().from(schema.surveyResponses).where(eq(schema.surveyResponses.surveyId, closedSurveyId));

    await service.approvePendingResponse(pending.id);

    const [survey] = await db.select().from(schema.surveys).where(eq(schema.surveys.id, closedSurveyId));
    const [response] = await db.select().from(schema.surveyResponses).where(eq(schema.surveyResponses.id, pending.id));
    expect(survey.completedCount).toBe(2);
    expect(survey.status).toBe('closed');
    expect(response.status).toBe('submitted');
  });

  it('does not approve a pending lottery response after the draw is sealed', async () => {
    const drawnSurveyId = '33333333-3333-3333-3333-333333333354';
    const drawnRespondentId = '11111111-1111-1111-1111-111111111134';
    await client.exec(`
      INSERT INTO users (id, email, role, display_name)
      VALUES ('${drawnRespondentId}', 'drawn-lottery-approval@test.local', 'respondent', 'Drawn Lottery Approval');
      INSERT INTO respondent_profiles (user_id) VALUES ('${drawnRespondentId}');
      INSERT INTO surveys (
        id, surveyor_id, title, status, reward_mode, lottery_prize,
        lottery_winner_count, lottery_draw_mode, target_count, completed_count,
        lottery_terms_accepted_at, lottery_drawn_at
      )
      VALUES (
        '${drawnSurveyId}', '${SURVEYOR_ID}', 'Drawn Lottery Approval Survey', 'closed',
        'lottery', '餐券', 1, 'manual', 2, 1, NOW(), NOW()
      );
      INSERT INTO survey_responses (survey_id, respondent_id, status, submitted_at)
      VALUES ('${drawnSurveyId}', '${drawnRespondentId}', 'pending_review', NOW());
    `);
    const [pending] = await db.select().from(schema.surveyResponses).where(eq(schema.surveyResponses.surveyId, drawnSurveyId));

    await expect(service.approvePendingResponse(pending.id))
      .rejects.toThrow('抽獎已完成，無法再補入參與名單');

    const [survey] = await db.select().from(schema.surveys).where(eq(schema.surveys.id, drawnSurveyId));
    const [response] = await db.select().from(schema.surveyResponses).where(eq(schema.surveyResponses.id, pending.id));
    expect(survey.completedCount).toBe(1);
    expect(response.status).toBe('pending_review');
  });

  it.each([
    { scenario: 'overlapping audits of a pending response', status: 'pending_review', manual: false },
    { scenario: 'overlapping audits of a submitted response', status: 'submitted', manual: false },
    { scenario: 'manual approval during a delayed audit', status: 'pending_review', manual: true },
  ] as const)('counts and rewards a response only once for $scenario', async ({ status, manual }) => {
    const [survey] = await db.insert(schema.surveys).values({
      surveyorId: SURVEYOR_ID, title: 'Audit race', status: 'published', targetCount: 5,
      completedCount: status === 'submitted' ? 1 : 0, rewardPoints: 20,
    }).returning();
    const [response] = await db.insert(schema.surveyResponses).values({
      surveyId: survey.id, respondentId: RESPONDENT_ID, status, submittedAt: new Date(),
    }).returning();
    const audit = (service as unknown as { qualityAudit: QualityAuditService }).qualityAudit;
    const sample = await audit.audit('mock', { fillDurationSeconds: 60 });
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const spy = vi.spyOn(audit, 'audit').mockImplementation(async () => {
      await gate;
      return manual ? sample : { ...sample, finalScore: 95, status: 'passed' };
    });
    issueReward.mockClear();
    const pending = [service.retryQualityAudit(response.id)];
    if (!manual) pending.push(service.retryQualityAudit(response.id));
    try {
      await vi.waitFor(() => expect(spy).toHaveBeenCalledTimes(pending.length));
      if (manual) await service.approvePendingResponse(response.id);
    } finally {
      release();
      await Promise.all(pending);
      spy.mockRestore();
    }
    const [saved] = await db.select({
      status: schema.surveyResponses.status, completedCount: schema.surveys.completedCount,
    }).from(schema.surveyResponses)
      .innerJoin(schema.surveys, eq(schema.surveyResponses.surveyId, schema.surveys.id))
      .where(eq(schema.surveyResponses.id, response.id));
    expect(saved).toEqual({ status: 'submitted', completedCount: 1 });
    expect(issueReward).toHaveBeenCalledTimes(1);
  });

  it.each([
    { status: 'passed', score: 95, cached: false },
    { status: 'suspicious', score: 60, cached: true },
    { status: 'rejected', score: 30, cached: false },
  ] as const)('keeps one acceptance after manual approval and a $status audit retry', async ({ status, score, cached }) => {
    const [survey] = await db.insert(schema.surveys).values({
      surveyorId: SURVEYOR_ID, title: 'Manual decision', status: 'published', targetCount: 1, rewardPoints: 20,
    }).returning();
    const audit = (service as unknown as { qualityAudit: QualityAuditService }).qualityAudit;
    const breakdown = { ...await audit.audit('mock', { fillDurationSeconds: 60 }), status, finalScore: score };
    const [response] = await db.insert(schema.surveyResponses).values({
      surveyId: survey.id, respondentId: RESPONDENT_ID, status: 'pending_review',
      qualityScore: cached ? score : null, qualityBreakdown: cached ? breakdown : null,
    }).returning();
    const completed = async () => {
      const [profile] = await db.select().from(schema.respondentProfiles).where(eq(schema.respondentProfiles.userId, RESPONDENT_ID));
      return profile.totalCompleted;
    };
    const before = await completed();
    issueReward.mockClear();
    sendRespondentThankYou.mockClear();
    await service.approvePendingResponse(response.id);
    const history = async () => (await service.getMyResponses(RESPONDENT_ID)).find(row => row.responseId === response.id);
    expect((await history())?.qualityBreakdown).toEqual(cached ? breakdown : null);

    const spin = vi.spyOn((service as unknown as { spin: SpinService }).spin, 'grantChance');
    const spy = vi.spyOn(audit, 'audit').mockResolvedValue(breakdown);
    try {
      await service.retryQualityAudit(response.id);
      await service.retryQualityAudit(response.id);
      expect(spin).toHaveBeenCalledTimes(!cached && status !== 'rejected' ? 1 : 0);
    } finally {
      spin.mockRestore();
      spy.mockRestore();
    }
    const [saved] = await db.select().from(schema.surveys).where(eq(schema.surveys.id, survey.id));
    expect(saved).toMatchObject({ status: 'closed', completedCount: 1 });
    const report = await history();
    expect(report).toMatchObject({ status: 'submitted', qualityScore: score });
    expect(report?.qualityBreakdown).toEqual(breakdown);
    expect(issueReward).toHaveBeenCalledTimes(1);
    expect(sendRespondentThankYou).toHaveBeenCalledTimes(1);
    expect(await completed()).toBe(before + 1);
  });

  it('retries a stuck quality audit without repeating accepted-response side effects', async () => {
    const retrySurveyId = '33333333-3333-3333-3333-333333333353';
    const retryRespondentId = '11111111-1111-1111-1111-111111111133';
    await client.exec(`
      INSERT INTO users (id, email, role, display_name)
      VALUES ('${retryRespondentId}', 'quality-retry@test.local', 'respondent', 'Quality Retry');
      INSERT INTO respondent_profiles (user_id) VALUES ('${retryRespondentId}');
      INSERT INTO surveys (id, surveyor_id, title, status, reward_points, target_count, completed_count, published_at)
      VALUES ('${retrySurveyId}', '${SURVEYOR_ID}', 'Quality Retry Survey', 'published', 35, 10, 1, NOW());
      INSERT INTO survey_responses (survey_id, respondent_id, status, submitted_at)
      VALUES ('${retrySurveyId}', '${retryRespondentId}', 'submitted', NOW());
    `);
    const qualityAudit = (service as unknown as { qualityAudit: QualityAuditService }).qualityAudit;
    const originalAudit = qualityAudit.audit.bind(qualityAudit);
    issueReward.mockClear();
    qualityAudit.audit = vi.fn(async () => ({
      behaviorScore: 95,
      signalScores: {
        timing: 95,
        attentionCheck: null,
        reverseConsistency: null,
        textQuality: 95,
        choicePattern: 95,
      },
      llmScore: null,
      llmReasoning: null,
      llmEvidence: [],
      finalScore: 95,
      status: 'passed' as const,
      flags: [],
    }));

    try {
      const [response] = await db
        .select()
        .from(schema.surveyResponses)
        .where(eq(schema.surveyResponses.surveyId, retrySurveyId));
      await service.retryQualityAudit(response.id);
      await service.retryQualityAudit(response.id);

      expect(issueReward).toHaveBeenCalledTimes(1);
      const [profile] = await db
        .select()
        .from(schema.respondentProfiles)
        .where(eq(schema.respondentProfiles.userId, retryRespondentId));
      expect(profile.totalCompleted).toBe(1);
    } finally {
      qualityAudit.audit = originalAudit;
    }
  });

  it('does not issue fixed cash rewards when a lottery response is re-audited', async () => {
    const retrySurveyId = '33333333-3333-3333-3333-333333333355';
    const retryRespondentId = '11111111-1111-1111-1111-111111111135';
    await client.exec(`
      INSERT INTO users (id, email, role, display_name)
      VALUES ('${retryRespondentId}', 'lottery-quality-retry@test.local', 'respondent', 'Lottery Quality Retry');
      INSERT INTO respondent_profiles (user_id) VALUES ('${retryRespondentId}');
      INSERT INTO surveys (
        id, surveyor_id, title, status, reward_mode, reward_points, lottery_prize,
        lottery_winner_count, lottery_draw_mode, target_count, completed_count,
        published_at, lottery_terms_accepted_at
      )
      VALUES (
        '${retrySurveyId}', '${SURVEYOR_ID}', 'Lottery Quality Retry Survey', 'published',
        'lottery', 999, '餐券', 1, 'manual', 10, 1, NOW(), NOW()
      );
      INSERT INTO survey_responses (survey_id, respondent_id, status, submitted_at)
      VALUES ('${retrySurveyId}', '${retryRespondentId}', 'submitted', NOW());
    `);
    const qualityAudit = (service as unknown as { qualityAudit: QualityAuditService }).qualityAudit;
    const originalAudit = qualityAudit.audit.bind(qualityAudit);
    issueReward.mockClear();
    qualityAudit.audit = vi.fn(async () => ({
      behaviorScore: 95,
      signalScores: {
        timing: 95,
        attentionCheck: null,
        reverseConsistency: null,
        textQuality: 95,
        choicePattern: 95,
      },
      llmScore: null,
      llmReasoning: null,
      llmEvidence: [],
      finalScore: 95,
      status: 'passed' as const,
      flags: [],
    }));

    try {
      const [response] = await db
        .select()
        .from(schema.surveyResponses)
        .where(eq(schema.surveyResponses.surveyId, retrySurveyId));
      await service.retryQualityAudit(response.id);

      expect(issueReward).not.toHaveBeenCalled();
      const thankYouCalls = sendRespondentThankYou.mock.calls as unknown as Array<[string, string, number]>;
      expect(thankYouCalls.some(([respondentId]) => respondentId === retryRespondentId)).toBe(false);
      expect(createNotification).toHaveBeenCalledWith(expect.objectContaining({
        userId: retryRespondentId,
        title: '抽獎資格已確認',
        metadata: expect.objectContaining({ lottery: true, responseId: response.id }),
      }));
    } finally {
      qualityAudit.audit = originalAudit;
    }
  });

  it('accepts zero on a zero-based rating scale and rejects values above the configured maximum', async () => {
    const zeroRespondentId = '11111111-1111-1111-1111-111111111116';
    const invalidRespondentId = '11111111-1111-1111-1111-111111111117';
    const ratingSurveyId = '33333333-3333-3333-3333-333333333338';
    const ratingQuestionId = '44444444-4444-4444-4444-444444444448';
    await client.exec(`
      INSERT INTO users (id, email, role, display_name) VALUES
        ('${zeroRespondentId}', 'rating-zero@test.local', 'respondent', 'Rating Zero'),
        ('${invalidRespondentId}', 'rating-invalid@test.local', 'respondent', 'Rating Invalid');
      INSERT INTO respondent_profiles (user_id) VALUES
        ('${zeroRespondentId}'),
        ('${invalidRespondentId}');
      INSERT INTO surveys (id, surveyor_id, title, status, reward_points, target_count, completed_count, published_at)
      VALUES ('${ratingSurveyId}', '${SURVEYOR_ID}', 'Rating Survey', 'published', 0, 10, 0, NOW());
      INSERT INTO survey_questions (id, survey_id, type, title, sort_order, is_required, config)
      VALUES ('${ratingQuestionId}', '${ratingSurveyId}', 'rating', 'Rating question', 0, true, '{"scaleStart": 0, "maxRating": 5}');
    `);

    await service.submitResponse(ratingSurveyId, zeroRespondentId, {
      answers: [{ questionId: ratingQuestionId, ratingValue: 0 }],
    });
    await expect(service.submitResponse(ratingSurveyId, invalidRespondentId, {
      answers: [{ questionId: ratingQuestionId, ratingValue: 6 }],
    })).rejects.toThrow('評分答案必須介於 0 至 5 之間');

    const answers = await db
      .select({ ratingValue: schema.responseAnswers.ratingValue })
      .from(schema.responseAnswers)
      .where(eq(schema.responseAnswers.surveyId, ratingSurveyId));
    expect(answers).toEqual([{ ratingValue: 0 }]);

    await db
      .update(schema.surveyResponses)
      .set({ status: 'submitted' })
      .where(eq(schema.surveyResponses.surveyId, ratingSurveyId));
    const stats = await service.getSurveyStats(ratingSurveyId, SURVEYOR_ID);
    expect(stats.questionStats[0]).toMatchObject({
      averageRating: 0,
      ratingMin: 0,
      ratingMax: 5,
      ratingBuckets: [
        { value: 0, count: 1 },
        { value: 1, count: 0 },
        { value: 2, count: 0 },
        { value: 3, count: 0 },
        { value: 4, count: 0 },
        { value: 5, count: 0 },
      ],
    });
  });

  it('rejects duplicate question answers before writing analytics data', async () => {
    const respondentId = '11111111-1111-1111-1111-111111111118';
    const surveyId = '33333333-3333-3333-3333-333333333339';
    const questionId = '44444444-4444-4444-4444-444444444449';
    await client.exec(`
      INSERT INTO users (id, email, role, display_name)
      VALUES ('${respondentId}', 'duplicate-answer@test.local', 'respondent', 'Duplicate Answer');
      INSERT INTO respondent_profiles (user_id) VALUES ('${respondentId}');
      INSERT INTO surveys (id, surveyor_id, title, status, reward_points, target_count, completed_count, published_at)
      VALUES ('${surveyId}', '${SURVEYOR_ID}', 'Duplicate Answer Survey', 'published', 0, 10, 0, NOW());
      INSERT INTO survey_questions (id, survey_id, type, title, sort_order, is_required)
      VALUES ('${questionId}', '${surveyId}', 'rating', 'Rating question', 0, true);
    `);

    await expect(service.submitResponse(surveyId, respondentId, {
      answers: [
        { questionId, ratingValue: 3 },
        { questionId, ratingValue: 4 },
      ],
    })).rejects.toThrow('同一題目只能提交一份答案');
  });

  it('rejects missing required answers even when the survey has no skip logic', async () => {
    const respondentId = '11111111-1111-1111-1111-111111111119';
    const surveyId = '33333333-3333-3333-3333-333333333340';
    const requiredQuestionId = '44444444-4444-4444-4444-444444444450';
    const optionalQuestionId = '44444444-4444-4444-4444-444444444451';
    await client.exec(`
      INSERT INTO users (id, email, role, display_name)
      VALUES ('${respondentId}', 'required-answer@test.local', 'respondent', 'Required Answer');
      INSERT INTO respondent_profiles (user_id) VALUES ('${respondentId}');
      INSERT INTO surveys (id, surveyor_id, title, status, reward_points, target_count, completed_count, published_at)
      VALUES ('${surveyId}', '${SURVEYOR_ID}', 'Required Answer Survey', 'published', 0, 10, 0, NOW());
      INSERT INTO survey_questions (id, survey_id, type, title, sort_order, is_required) VALUES
        ('${requiredQuestionId}', '${surveyId}', 'text', 'Required question', 0, true),
        ('${optionalQuestionId}', '${surveyId}', 'text', 'Optional question', 1, false);
    `);

    await expect(service.submitResponse(surveyId, respondentId, {
      answers: [{ questionId: optionalQuestionId, textAnswer: 'optional only' }],
    })).rejects.toThrow('尚有必填題目未作答');

    const evaluate = vi.spyOn(service['antiCheat'], 'evaluate');
    const answer = { questionId: requiredQuestionId, textAnswer: '偏好中焙' };
    await service.submitResponse(surveyId, respondentId, {
      answers: [answer, { questionId: optionalQuestionId, textAnswer: '  ' }],
    });
    expect(evaluate.mock.calls[0].slice(0, 2)).toEqual([[answer], 1]);
    evaluate.mockRestore();
  });

  it('rejects option ids that belong to another question', async () => {
    const respondentId = '11111111-1111-1111-1111-111111111120';
    const surveyId = '33333333-3333-3333-3333-333333333341';
    const questionId = '44444444-4444-4444-4444-444444444452';
    const otherQuestionId = '44444444-4444-4444-4444-444444444453';
    const optionId = '55555555-5555-5555-8555-555555555550';
    const otherOptionId = '55555555-5555-5555-8555-555555555551';
    await client.exec(`
      INSERT INTO users (id, email, role, display_name)
      VALUES ('${respondentId}', 'foreign-option@test.local', 'respondent', 'Foreign Option');
      INSERT INTO respondent_profiles (user_id) VALUES ('${respondentId}');
      INSERT INTO surveys (id, surveyor_id, title, status, reward_points, target_count, completed_count, published_at)
      VALUES ('${surveyId}', '${SURVEYOR_ID}', 'Foreign Option Survey', 'published', 0, 10, 0, NOW());
      INSERT INTO survey_questions (id, survey_id, type, title, sort_order, is_required) VALUES
        ('${questionId}', '${surveyId}', 'single_choice', 'Question A', 0, true),
        ('${otherQuestionId}', '${surveyId}', 'single_choice', 'Question B', 1, false);
      INSERT INTO question_options (id, question_id, label, sort_order) VALUES
        ('${optionId}', '${questionId}', 'A1', 0),
        ('${otherOptionId}', '${otherQuestionId}', 'B1', 0);
    `);

    await expect(service.submitResponse(surveyId, respondentId, {
      answers: [{ questionId, selectedOptionIds: [otherOptionId] }],
    })).rejects.toThrow('選項答案不屬於對應題目');
  });

  it.each([true, false])('mixed skip rules keep the destination required and accept its answer (answered: %s)', async answered => {
    const [user] = await db.insert(schema.users).values({
      email: `mixed-${answered}@test.local`, displayName: '測試', role: 'respondent',
    }).returning();
    const [survey] = await db.insert(schema.surveys).values({
      surveyorId: SURVEYOR_ID, status: 'published', title: '混用跳題', targetCount: 5, rewardPoints: 0,
    }).returning();
    const surveyId = survey.id;
    const [first, middle, last] = await db.insert(schema.surveyQuestions).values([
      { surveyId, type: 'single_choice', title: '分流', sortOrder: 0, isRequired: true,
        config: { variant: 'yes_no', skipLogic: [{ selectedOptionLabel: '否', skipToQuestionIndex: 2 }] } },
      { surveyId, type: 'text', title: '跳過此題', sortOrder: 10, isRequired: false },
      { surveyId, type: 'rating', title: '評分', sortOrder: 20, isRequired: true },
    ]).returning();
    await db.insert(schema.surveyLogicRules).values({
      surveyId, triggerQuestionId: middle.id, targetQuestionId: last.id, action: 'hide', condition: 'is_empty',
    });
    const form = await service.getPublicSurvey(surveyId, user.id);
    expect(form).toMatchObject({logicRules: [{ triggerQuestionId: middle.id, targetQuestionId: last.id, action: 'hide' }]});
    await expect(service.submitResponse(surveyId, user.id, { answers: [
      { questionId: first.id, selectedOptionIds: ['yes'] },
      { questionId: last.id, ratingValue: 5 },
    ] })).rejects.toThrow('應被隱藏');
    const result = await service.submitResponse(surveyId, user.id, { answers: [
      { questionId: first.id, selectedOptionIds: ['no'] },
      ...(answered ? [{ questionId: last.id, ratingValue: 4 }] : []),
    ] }).catch((error: unknown) => {
      if (answered) throw error;
      expect(error).toMatchObject({ message: '尚有必填題目未作答' });
      return null;
    });
    // Wait for any accepted response to finish its background audit before closing PGlite.
    if (!result) return;
    const { responseId } = result;
    await vi.waitFor(async () => {
      const [row] = await db.select().from(schema.surveyResponses).where(eq(schema.surveyResponses.id, responseId));
      expect(row.qualityScore).toBe(60);
    }, { timeout: 5000 });
    expect(answered).toBe(true);
    const stored = await db.select().from(schema.responseAnswers).where(eq(schema.responseAnswers.responseId, responseId));
    expect(stored.map(a => a.questionId).sort()).toEqual([first.id, last.id].sort());
  });

  it('ignores empty hidden answers while enforcing show rules', async () => {
    const respondentId = '11111111-1111-1111-1111-111111111121';
    const surveyId = '33333333-3333-3333-3333-333333333342';
    const triggerQuestionId = '44444444-4444-4444-4444-444444444454';
    const hiddenQuestionId = '44444444-4444-4444-4444-444444444455';
    await client.exec(`
      INSERT INTO users (id, email, role, display_name)
      VALUES ('${respondentId}', 'hidden-empty@test.local', 'respondent', 'Hidden Empty');
      INSERT INTO respondent_profiles (user_id) VALUES ('${respondentId}');
      INSERT INTO surveys (id, surveyor_id, title, status, reward_points, target_count, completed_count, published_at)
      VALUES ('${surveyId}', '${SURVEYOR_ID}', 'Hidden Empty Survey', 'published', 0, 10, 0, NOW());
      INSERT INTO survey_questions (id, survey_id, type, title, sort_order, is_required) VALUES
        ('${triggerQuestionId}', '${surveyId}', 'text', 'Trigger question', 0, true),
        ('${hiddenQuestionId}', '${surveyId}', 'text', 'Hidden question', 1, true);
      INSERT INTO survey_logic_rules (survey_id, trigger_question_id, condition, value, action, target_question_id, sort_order)
      VALUES ('${surveyId}', '${triggerQuestionId}', 'eq', 'show details', 'show', '${hiddenQuestionId}', 0);
    `);

    await expect(service.submitResponse(surveyId, respondentId, {
      answers: [
        { questionId: triggerQuestionId, textAnswer: 'skip' },
        { questionId: hiddenQuestionId },
      ],
    })).resolves.toMatchObject({ flagged: false });
    await vi.waitFor(async () => {
      const [response] = await db
        .select({ status: schema.surveyResponses.status })
        .from(schema.surveyResponses)
        .where(eq(schema.surveyResponses.surveyId, surveyId));
      expect(response.status).toBe('pending_review');
    });
    await db
      .update(schema.surveyResponses)
      .set({ status: 'submitted' })
      .where(eq(schema.surveyResponses.surveyId, surveyId));

    const stats = await service.getSurveyStats(surveyId, SURVEYOR_ID);
    expect(stats.questionStats).toEqual(expect.arrayContaining([
      expect.objectContaining({ questionId: triggerQuestionId, totalAnswers: 1 }),
      expect.objectContaining({ questionId: hiddenQuestionId, totalAnswers: 0 }),
    ]));
  });

  it('accepts yes-no synthetic options and exposes their statistics', async () => {
    const respondentId = '11111111-1111-1111-1111-111111111122';
    const surveyId = '33333333-3333-3333-3333-333333333343';
    const questionId = '44444444-4444-4444-4444-444444444456';
    await client.exec(`
      INSERT INTO users (id, email, role, display_name)
      VALUES ('${respondentId}', 'yes-no@test.local', 'respondent', 'Yes No');
      INSERT INTO respondent_profiles (user_id) VALUES ('${respondentId}');
      INSERT INTO surveys (id, surveyor_id, title, status, reward_points, target_count, completed_count, published_at)
      VALUES ('${surveyId}', '${SURVEYOR_ID}', 'Yes No Survey', 'published', 0, 10, 0, NOW());
      INSERT INTO survey_questions (id, survey_id, type, title, sort_order, is_required, config)
      VALUES ('${questionId}', '${surveyId}', 'single_choice', 'Yes or no?', 0, true, '{"variant": "yes_no"}');
    `);

    await service.submitResponse(surveyId, respondentId, {
      answers: [{ questionId, selectedOptionIds: ['yes'] }],
    });
    await vi.waitFor(async () => {
      const [response] = await db
        .select({ status: schema.surveyResponses.status })
        .from(schema.surveyResponses)
        .where(eq(schema.surveyResponses.surveyId, surveyId));
      expect(response.status).toBe('pending_review');
    });
    await db
      .update(schema.surveyResponses)
      .set({ status: 'submitted' })
      .where(eq(schema.surveyResponses.surveyId, surveyId));

    const stats = await service.getSurveyStats(surveyId, SURVEYOR_ID);
    expect(stats.questionStats[0]).toMatchObject({
      optionCounts: [
        { optionId: 'yes', label: '是', count: 1 },
        { optionId: 'no', label: '否', count: 0 },
      ],
    });

    for (const [id, label] of [['yes', '是'], ['no', '否']]) {
      if (id === 'no') {
        await db.update(schema.responseAnswers).set({ selectedOptionIds: [id] })
          .where(eq(schema.responseAnswers.questionId, questionId));
      }
      const json = await service.exportSurveyResponsesJson(surveyId, SURVEYOR_ID);
      const csv = await service.exportSurveyResponsesCsv(surveyId, SURVEYOR_ID);
      expect.soft(json.responses[0]).toMatchObject({ answers: [{ questionId, value: [label] }] });
      expect.soft(csv.trim().split(',').pop()).toBe(label);
    }
  });
  it('rejects a blank optional matrix before recording a submission', async () => {
    const [survey] = await db.insert(schema.surveys).values({
      title: '選填矩陣', surveyorId: SURVEYOR_ID, status: 'published', targetCount: 2, rewardPoints: 0,
    }).returning();
    const [question] = await db.insert(schema.surveyQuestions).values({
      surveyId: survey.id, type: 'matrix', title: '評價', sortOrder: 0, isRequired: false,
      config: { matrix: { rows: ['環境', '服務'], columns: ['好', '普通'] } },
    }).returning();
    const submit = (textAnswer: string) => service.submitResponse(survey.id, RESPONDENT_ID, {
      answers: [{ questionId: question.id, textAnswer }],
    });
    await expect(submit('{}')).rejects.toThrow('至少回答一題');
    const rows = await db.select().from(schema.surveyResponses).where(eq(schema.surveyResponses.surveyId, survey.id));
    expect(rows).toHaveLength(0);
    const result = await submit(JSON.stringify({ 服務: '好' }));
    // The mock audit moves this response to pending review, then releases its quota slot.
    // Wait for both writes before the isolated test closes PGlite.
    await vi.waitFor(async () => {
      const [row] = await db.select({
        status: schema.surveyResponses.status,
        completedCount: schema.surveys.completedCount,
      }).from(schema.surveyResponses)
        .innerJoin(schema.surveys, eq(schema.surveyResponses.surveyId, schema.surveys.id))
        .where(eq(schema.surveyResponses.id, result.responseId));
      expect(row).toEqual({ status: 'pending_review', completedCount: 0 });
    });
  });

  it('does not send matrix JSON to manual review as long free text', async () => {
    const surveyId = '33333333-3333-4333-8333-333333333399';
    const questionId = '44444444-4444-4444-8444-444444444499';
    await client.exec(`
      INSERT INTO surveys (id, surveyor_id, title, status, reward_points, target_count, completed_count, published_at)
      VALUES ('${surveyId}', '${SURVEYOR_ID}', 'Matrix', 'published', 0, 10, 0, NOW());
      INSERT INTO survey_questions (id, survey_id, type, title, sort_order, is_required)
      VALUES ('${questionId}', '${surveyId}', 'matrix', 'Rating', 0, true);
    `);
    const result = await service.submitResponse(surveyId, RESPONDENT_ID, {
      answers: [{ questionId, textAnswer: JSON.stringify({ brandA: 'good', brandB: 'fair' }) }],
    });
    // The asynchronous audit mock writes a score after the immediate submit decision.
    await vi.waitFor(async () => {
      const [row] = await db.select().from(schema.surveyResponses)
        .where(eq(schema.surveyResponses.id, result.responseId));
      expect(row.qualityScore).not.toBeNull();
    });
    const stats = await service.getSurveyStats(surveyId, SURVEYOR_ID);
    expect(stats).toMatchObject({ totalResponses: 0, pendingReview: 1, excluded: 0 });
    expect(stats.questionStats[0].totalAnswers).toBe(0);
    expect(stats.qualityDistribution).toMatchObject({ total: 1, suspicious: 1, rejected: 0 });
    const list = await service.getRespondents(surveyId, SURVEYOR_ID);
    expect(list).toMatchObject({ total: 1, respondents: [{ status: 'pending_review', qualityScore: 60 }] });
    expect(list.respondents[0]).not.toHaveProperty('respondentId');
    expect(result.flagged).toBe(false);
  });

  it('excludes structured and encrypted text from immediate prose checks without dropping answers', async () => {
    const [survey] = await db.insert(schema.surveys).values({
      title: 'Structured fields', surveyorId: SURVEYOR_ID, status: 'published', targetCount: 10, rewardPoints: 0,
    }).returning();
    const fields = [
      { config: { inputType: 'numeric' }, value: '12345678901' },
      { config: { inputType: 'date' }, value: '2026-12-18' },
      { config: { inputType: 'time' }, value: '12:30' },
      { config: { encrypted: true }, value: 'synthetic-private' },
      { config: { inputType: 'short' }, value: '紅茶' },
    ];
    const questions = await db.insert(schema.surveyQuestions).values(fields.map(({ config }, sortOrder) => ({
      surveyId: survey.id, type: 'text' as const, title: 'Field', config, sortOrder, isRequired: true,
    }))).returning();
    const evaluate = vi.spyOn(service['antiCheat'], 'evaluate');
    try {
      const result = await service.submitResponse(survey.id, RESPONDENT_ID, {
        answers: questions.map(q => ({ questionId: q.id, textAnswer: fields[q.sortOrder].value })),
      });
      await vi.waitFor(async () => {
        const [row] = await db.select().from(schema.surveyResponses)
          .where(eq(schema.surveyResponses.id, result.responseId));
        expect(row.qualityScore).not.toBeNull();
      });
      expect(result.flagged).toBe(false);
      const [checked] = evaluate.mock.calls[0];
      expect(checked).toHaveLength(fields.length);
      expect(checked.map(a => a.textAnswer).filter(Boolean)).toEqual(['紅茶']);
      const stored = await db.select().from(schema.responseAnswers)
        .where(eq(schema.responseAnswers.responseId, result.responseId));
      expect(stored).toHaveLength(fields.length);
      expect(stored.map(a => a.textAnswer)).toContain('12345678901');
    } finally {
      evaluate.mockRestore();
    }
  });

  it('requires a complete ranking, branches only on first place and exports order with a zero and a high slider value', async () => {
    const [survey] = await db.insert(schema.surveys).values({
      title: '排序與量表', surveyorId: SURVEYOR_ID, status: 'published', targetCount: 5, rewardPoints: 0,
    }).returning();
    const surveyId = survey.id;
    const [rank, pic, slider, nps] = await db.insert(schema.surveyQuestions).values([
      { surveyId, type: 'multiple_choice', title: '排序', sortOrder: 0, isRequired: true,
        config: { variant: 'ranking', skipLogic: [{ selectedOptionLabel: '乙', skipToQuestionIndex: 2 }] } },
      { surveyId, type: 'single_choice', title: '圖片', sortOrder: 1, isRequired: true, config: { variant: 'image_choice' } },
      { surveyId, type: 'rating', title: '滑桿', sortOrder: 2, isRequired: true, config: { variant: 'slider', scaleStart: 5, maxRating: 95, step: 5 } },
      { surveyId, type: 'rating', title: '推薦', sortOrder: 30, isRequired: true, config: { variant: 'nps', scaleStart: 0, maxRating: 10 } },
    ]).returning();
    const [first, second] = await db.insert(schema.questionOptions).values(['甲', '乙'].map((label, sortOrder) => ({
      questionId: rank.id, label, sortOrder,
    }))).returning();
    const submit = (selectedOptionIds: string[], ratingValue = 85) => service.submitResponse(surveyId, RESPONDENT_ID, { answers: [
      { questionId: rank.id, selectedOptionIds }, { questionId: slider.id, ratingValue }, { questionId: nps.id, ratingValue: 0 },
    ] });
    await expect(submit([second.id])).rejects.toThrow('排列全部選項');
    await expect(submit([second.id, first.id], 84)).rejects.toThrow('間距');
    await expect(submit([first.id, second.id])).rejects.toThrow('尚有必填題目未作答');
    await submit([second.id, first.id]);
    // Wait for the background mock audit before accepting this test response for statistics.
    await vi.waitFor(async () => {
      const [row] = await db.select().from(schema.surveyResponses).where(eq(schema.surveyResponses.surveyId, surveyId));
      expect(row.qualityScore).toBe(60);
    }, { timeout: 5000 });
    await db.update(schema.surveyResponses).set({ status: 'submitted' }).where(eq(schema.surveyResponses.surveyId, surveyId));
    const stats = await service.getSurveyStats(surveyId, SURVEYOR_ID);
    expect(stats.questionStats[0]).toMatchObject({ variant: 'ranking', optionCounts: [{ count: 0 }, { count: 1 }] });
    expect(stats.questionStats[1]).toMatchObject({ questionId: pic.id, totalAnswers: 0 });
    expect(stats.questionStats[2]).toMatchObject({ ratingMin: 5, ratingMax: 95, averageRating: 85 });
    const csv = await service.exportSurveyResponsesCsv(surveyId, SURVEYOR_ID);
    expect(csv).toContain('Q1_排序,Q2_圖片,Q3_滑桿,Q4_推薦');
    expect(csv).toContain(',乙|甲,,85,0');
    const json = await service.exportSurveyResponsesJson(surveyId, SURVEYOR_ID);
    expect(json.questions.map(q => [q.order, q.typeLabel])).toEqual([
      [1, '排序（第一名）'], [2, '圖片選擇'], [3, '滑桿'], [4, 'NPS'],
    ]);
    expect(json.responses[0].answers).toMatchObject([
      { order: 1, value: ['乙', '甲'] }, { order: 2, value: null }, { order: 3, value: 85 }, { order: 4, value: 0 },
    ]);
  });

  it('keeps dates, times, private fields and attention checks out of insight samples and evidence', async () => {
    const [{ id: surveyId }] = await db.insert(schema.surveys).values({
      title: '到店調查', surveyorId: SURVEYOR_ID, status: 'published', targetCount: 5, rewardPoints: 0,
    }).returning();
    const [{ id: responseId }] = await db.insert(schema.surveyResponses).values({
      surveyId, respondentId: RESPONDENT_ID, status: 'submitted',
    }).returning();
    const fields = [
      { title: '指定指令', config: { isAttentionCheck: true }, value: '指定答案' },
      { title: '到店日', config: { inputType: 'date' }, value: '2026-09-18' },
      { title: '抵達時刻', config: { inputType: 'time' }, value: '16:43' },
      { title: '私密欄位', config: { encrypted: true }, value: '私密資料' },
      { title: '服務建議', config: { inputType: 'short' }, value: '座位舒適' },
    ];
    const questions = await db.insert(schema.surveyQuestions).values(fields.map(({ title, config }, sortOrder) => ({
      surveyId, type: 'text' as const, title, config, sortOrder,
    }))).returning();
    await db.insert(schema.responseAnswers).values(questions.map(q => ({
      surveyId, responseId, questionId: q.id, textAnswer: fields[q.sortOrder].value,
    })));
    const chat = vi.fn().mockResolvedValue(JSON.stringify({ summary: '已整理', keyFindings: ['指定內容', '座位評價'] }));
    const insights = new AiInsightsService({ chat } as never);
    const excluded = /指定指令|指定答案|2026-09-18|16:43|私密欄位|私密資料/;
    const stats = await service.getSurveyStats(surveyId, SURVEYOR_ID);
    const fallback = await insights.analyze(stats, 'detailed');
    expect(chat).not.toHaveBeenCalled();
    expect.soft(JSON.stringify(fallback)).not.toMatch(excluded);
    expect.soft(fallback.keyFindings).toEqual([
      '「到店日」日期題共 1 人作答', '「抵達時刻」時間題共 1 人作答', expect.stringContaining('座位舒適'),
    ]);
    expect(stats.questionStats[1].sampleTexts).toEqual(['2026-09-18']);
    const users = await db.insert(schema.users).values([1, 2].map(i => ({
      role: 'respondent' as const, email: `insights-${i}@test.local`, displayName: `Insights ${i}`,
    }))).returning();
    await db.insert(schema.surveyResponses).values(users.map(user => ({
      surveyId, respondentId: user.id, status: 'submitted' as const,
    })));
    const full = await service.getSurveyStats(surveyId, SURVEYOR_ID);
    for (const report of ['simple', 'detailed'] as const) {
      chat.mockClear();
      const result = await insights.analyze(full, report);
      const prompt = chat.mock.calls[0][0][1].content;
      expect.soft(prompt).not.toMatch(excluded);
      expect.soft(prompt).toContain('Q2（日期題）：到店日');
      expect.soft(prompt).toContain('Q3（時間題）：抵達時刻');
      expect(prompt).toContain('座位舒適');
      expect.soft(result.keyFindings).toEqual(['指定內容', expect.stringContaining('座位舒適')]);
    }
  });

  it('limits both sentiment endpoints to open feedback and skips structured and private answers', async () => {
    const [{ id: surveyId }] = await db.insert(schema.surveys).values({
      title: '情緒分析範圍', surveyorId: SURVEYOR_ID, status: 'published', targetCount: 2, rewardPoints: 0,
    }).returning();
    const [{ id: responseId }] = await db.insert(schema.surveyResponses).values({
      surveyId, respondentId: RESPONDENT_ID, status: 'submitted',
    }).returning();
    const jsonChat = vi.fn().mockResolvedValue([]);
    const controller = new ResponsesController(service, new AiInsightsService({ jsonChat } as never), {} as never);
    const req = { user: { id: SURVEYOR_ID } } as unknown as Request;
    const cases = [
      { type: 'text', config: { inputType: 'numeric' }, value: '375' },
      { type: 'text', config: { inputType: 'date' }, value: '2026-01-02' },
      { type: 'text', config: { inputType: 'time' }, value: '14:35' },
      { type: 'text', config: { isAttentionCheck: true }, value: '指定答案' },
      { type: 'text', config: { encrypted: true }, value: '私密資料' },
      { type: 'text', title: '請輸入姓名', config: {}, value: '林測試' },
      { type: 'matrix', config: { matrix: { rows: ['服務'], columns: ['佳'] } }, value: '{"服務":"佳"}' },
      { type: 'text', config: { inputType: 'short' }, value: '很棒', feedback: true },
      { type: 'text', config: {}, value: '非常喜歡 test@example.test', feedback: true },
    ] as const;
    for (const [sortOrder, field] of cases.entries()) {
      const [{ id }] = await db.insert(schema.surveyQuestions).values({
        surveyId, title: 'title' in field ? field.title : '體驗' + sortOrder, type: field.type, config: field.config, sortOrder,
      }).returning();
      await db.insert(schema.responseAnswers).values({ surveyId, responseId, questionId: id, textAnswer: field.value });
      jsonChat.mockClear();
      const aggregate = await controller.getQuestionSentiment(surveyId, id, req);
      const individual = await controller.getResponseSentiments(surveyId, id, req);
      const expected = 'feedback' in field ? 1 : 0;
      const stats = await service.getSurveyStats(surveyId, SURVEYOR_ID);
      expect(stats.questionStats[sortOrder].sentimentEligible).toBe(!!expected);
      expect.soft(aggregate.sampleSize, field.value).toBe(expected);
      expect.soft(individual.sentiments, field.value).toHaveLength(expected);
      expect.soft(jsonChat, field.value).toHaveBeenCalledTimes(2 * expected);
      expect(JSON.stringify(jsonChat.mock.calls)).not.toContain('test@example.test');
    }
  });

  it('masks titles, labels, unencrypted names and legacy private fields in statistics, JSON, CSV and sentiments', async () => {
    const [survey] = await db.insert(schema.surveys).values({
      title: '回饋 meta@example.test', surveyorId: SURVEYOR_ID, status: 'published', targetCount: 2, rewardPoints: 0,
    }).returning();
    const surveyId = survey.id;
    const [name, legacy, feedback, choice] = await db.insert(schema.surveyQuestions).values([
      { surveyId, type: 'text', title: '請輸入姓名', sortOrder: 0 },
      { surveyId, type: 'text', title: '私密欄位', sortOrder: 1, config: { encrypted: true } },
      { surveyId, type: 'text', title: '甲'.repeat(24) + ' boundary@example.test', sortOrder: 2 },
      { surveyId, type: 'single_choice', title: '門市 0912-345-678', sortOrder: 3 },
    ]).returning();
    const [option] = await db.insert(schema.questionOptions).values({ questionId: choice.id, label: '台北 store@example.test', sortOrder: 0 }).returning();
    const [response] = await db.insert(schema.surveyResponses).values({
      surveyId, respondentId: RESPONDENT_ID, status: 'submitted', qualityScore: 90,
    }).returning();
    const ids = { surveyId, responseId: response.id };
    await db.insert(schema.responseAnswers).values([
      { ...ids, questionId: name.id, textAnswer: '林測試' },
      { ...ids, questionId: legacy.id, textAnswer: '私密代碼' },
      { ...ids, questionId: feedback.id, textAnswer: '喜歡 +886 912 345 678' },
      { ...ids, questionId: choice.id, selectedOptionIds: [option.id], textAnswer: '其他 other@example.test' },
    ]);
    for (const data of [await service.exportSurveyResponsesCsv(surveyId, SURVEYOR_ID),
      await service.exportSurveyResponsesJson(surveyId, SURVEYOR_ID), await service.getSurveyStats(surveyId, SURVEYOR_ID)]) {
      // A random UUID may contain '0912'. Still detect truncated phone numbers in every exported field.
      const content = JSON.stringify(data).replace(/\b[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}\b/gi, '');
      expect(content).not.toMatch(/@example|bound|0912|林測試|私密代碼|886 912/);
      expect(JSON.stringify(data)).toContain('喜歡 [已遮蔽]');
      expect(JSON.stringify(data)).toContain(ENCRYPTED_ANSWER_PLACEHOLDER);
    }
    for (const field of [name, legacy]) expect(await service.getTextAnswersForQuestion(surveyId, field.id, SURVEYOR_ID)).toEqual([]);
    expect(await service.getTextAnswersForQuestion(surveyId, feedback.id, SURVEYOR_ID))
      .toEqual([{ responseId: response.id, text: '喜歡 [已遮蔽]' }]);
    const original = await db.select().from(schema.responseAnswers).where(eq(schema.responseAnswers.questionId, feedback.id));
    expect(original[0].textAnswer).toBe('喜歡 +886 912 345 678');
  });

  it('keeps the full CSV header without phantom rows for empty and filtered surveys', async () => {
    const [survey] = await db.insert(schema.surveys).values({
      title: 'Empty CSV', surveyorId: SURVEYOR_ID, status: 'published', targetCount: 1, rewardPoints: 0,
    }).returning();
    await db.insert(schema.surveyQuestions).values({
      surveyId: survey.id, type: 'text', title: '留言', sortOrder: 1, // Older surveys use one-based order.
    });
    const header = 'response_id,submitted_at,fill_duration_sec,anti_cheat_score,quality_score,Q1_留言';
    expect.soft(await service.exportSurveyResponsesCsv(survey.id, SURVEYOR_ID)).toBe(header);
    await db.insert(schema.surveyResponses).values({
      surveyId: survey.id, respondentId: RESPONDENT_ID, status: 'submitted', qualityScore: 60,
    });
    const raw = await service.exportSurveyResponsesCsv(survey.id, SURVEYOR_ID);
    expect(raw.split('\n')).toEqual([header, expect.any(String)]);
    expect.soft(await service.exportSurveyResponsesCsv(survey.id, SURVEYOR_ID, { cleanOnly: true })).toBe(header);
  });

  it('numbers CSV columns by display order and keeps the first and fifth matrix selections', async () => {
    const [survey] = await db.insert(schema.surveys).values({
      title: 'Matrix CSV', surveyorId: SURVEYOR_ID, status: 'published', targetCount: 2, rewardPoints: 0,
    }).returning();
    const [matrix, text, rating] = await db.insert(schema.surveyQuestions).values([
      { surveyId: survey.id, type: 'matrix', title: '體驗', sortOrder: 5 },
      { surveyId: survey.id, type: 'text', title: '門市', sortOrder: 1 },
      { surveyId: survey.id, type: 'rating', title: '評分', sortOrder: 9, config: { scaleStart: 0, maxRating: 5 } },
    ]).returning();
    const [response] = await db.insert(schema.surveyResponses).values({
      surveyId: survey.id, respondentId: RESPONDENT_ID, status: 'submitted', qualityScore: 90,
    }).returning();
    const ids = { surveyId: survey.id, responseId: response.id };
    await db.insert(schema.responseAnswers).values([
      { ...ids, questionId: rating.id, ratingValue: 4 },
      { ...ids, questionId: matrix.id, textAnswer: JSON.stringify({ 服務: { 非常不同意: true, 非常同意: true } }) },
      { ...ids, questionId: text.id, textAnswer: '台北' },
    ]);
    // A second response bypassed the matrix. Its zero must stay under Q3.
    const [skipped] = await db.insert(schema.surveyResponses).values({
      surveyId: survey.id, respondentId: SURVEYOR_ID, status: 'submitted', qualityScore: 85,
    }).returning();
    await db.insert(schema.responseAnswers).values([
      { surveyId: survey.id, responseId: skipped.id, questionId: text.id, textAnswer: '台中' },
      { surveyId: survey.id, responseId: skipped.id, questionId: rating.id, ratingValue: 0 },
    ]);
    for (const cleanOnly of [false, true]) {
      const csv = await service.exportSurveyResponsesCsv(survey.id, SURVEYOR_ID, { cleanOnly });
      expect(csv).toContain('Q1_門市,Q2_體驗,Q3_評分\n');
      expect(csv.split('\n').find(row => row.startsWith(skipped.id))).toMatch(/,台中,,0$/);
      expect(csv).toContain(',台北,"{""服務"":{""非常不同意"":true,""非常同意"":true}}",4');
    }
  });

  it('escapes multiline headers, quoted options and formula-like text in creator CSV', async () => {
    const [survey] = await db.insert(schema.surveys).values({
      title: 'CSV formatting', surveyorId: SURVEYOR_ID, status: 'published', targetCount: 1, rewardPoints: 0,
    }).returning();
    const [choice, text] = await db.insert(schema.surveyQuestions).values([
      { surveyId: survey.id, type: 'single_choice', title: '品牌"甲"\n系列', sortOrder: 0 },
      { surveyId: survey.id, type: 'text', title: '留言', sortOrder: 1 },
    ]).returning();
    const [option] = await db.insert(schema.questionOptions).values({
      questionId: choice.id, label: '+季節,"限定"', sortOrder: 0,
    }).returning();
    const [response] = await db.insert(schema.surveyResponses).values({
      surveyId: survey.id, respondentId: RESPONDENT_ID, status: 'submitted', qualityScore: 90,
    }).returning();
    const ids = { surveyId: survey.id, responseId: response.id };
    await db.insert(schema.responseAnswers).values([
      { ...ids, questionId: choice.id, selectedOptionIds: [option.id] },
      { ...ids, questionId: text.id, textAnswer: '=1+1' },
    ]);
    for (const cleanOnly of [false, true]) {
      const csv = await service.exportSurveyResponsesCsv(survey.id, SURVEYOR_ID, { cleanOnly });
      expect(csv).toContain('"Q1_品牌""甲""\n系列",Q2_留言\n');
      expect(csv).toContain(`,"'+季節,""限定""",'=1+1`);
    }
  });

  it.each(['single_choice', 'multiple_choice'] as const)('keeps %s labels alongside redacted other text in creator exports', async type => {
    const [survey] = await db.insert(schema.surveys).values({
      title: 'Other export', surveyorId: SURVEYOR_ID, status: 'published', targetCount: 1, rewardPoints: 0,
    }).returning();
    const [question] = await db.insert(schema.surveyQuestions).values({
      surveyId: survey.id, type, title: '來源', sortOrder: 0,
    }).returning();
    const labels = type === 'multiple_choice' ? ['朋友', '其他（請填寫）'] : ['其他（請填寫）'];
    const options = await db.insert(schema.questionOptions).values(labels.map((label, sortOrder) => ({
      questionId: question.id, label, sortOrder,
    }))).returning();
    const [response] = await db.insert(schema.surveyResponses).values({
      surveyId: survey.id, respondentId: RESPONDENT_ID, status: 'submitted', qualityScore: 88,
    }).returning();
    await db.insert(schema.responseAnswers).values({
      responseId: response.id, surveyId: survey.id, questionId: question.id,
      selectedOptionIds: options.map(o => o.id), textAnswer: '社群, sample@example.test',
    });
    const json = await service.exportSurveyResponsesJson(survey.id, SURVEYOR_ID);
    const csv = await service.exportSurveyResponsesCsv(survey.id, SURVEYOR_ID, { cleanOnly: true });
    expect.soft(json.responses[0]).toMatchObject({ answers: [{ value: labels, otherText: '社群, [已遮蔽]' }] });
    expect.soft(csv).toContain(`"${labels.join('|')}（補充：社群, [已遮蔽]）"`);
    expect(JSON.stringify(json) + csv).not.toContain('sample@example.test');
  });

  it('keeps blank private answers missing in creator JSON and CSV', async () => {
    const [survey] = await db.insert(schema.surveys).values({
      title: 'Optional fields', surveyorId: SURVEYOR_ID, status: 'published', targetCount: 1, rewardPoints: 0,
    }).returning();
    const surveyId = survey.id;
    const [name, protectedField] = await db.insert(schema.surveyQuestions).values([
      { surveyId, type: 'text', title: '請輸入姓名', sortOrder: 0, isRequired: false },
      { surveyId, type: 'text', title: '私密欄位', sortOrder: 1, isRequired: false, config: { encrypted: true } },
    ]).returning();
    const [response] = await db.insert(schema.surveyResponses).values({
      surveyId, respondentId: RESPONDENT_ID, status: 'submitted', submittedAt: new Date(),
    }).returning();
    await db.insert(schema.responseAnswers).values([
      { surveyId, responseId: response.id, questionId: name.id, textAnswer: '   ' },
      { surveyId, responseId: response.id, questionId: protectedField.id, textAnswer: null },
    ]);
    const json = await service.exportSurveyResponsesJson(surveyId, SURVEYOR_ID);
    const csv = await service.exportSurveyResponsesCsv(surveyId, SURVEYOR_ID);
    expect.soft(json.responses[0].answers).toMatchObject([{ value: null }, { value: null }]);
    expect.soft(csv.trimEnd().split('\n')[1].split(',').slice(-2)).toEqual(['', '']);
  });

  it.each(['Json', 'Csv'] as const)('masks encrypted answers in creator %s exports', async format => {
    const [survey] = await db.insert(schema.surveys).values({
      title: 'Protected export', surveyorId: SURVEYOR_ID, status: 'published', targetCount: 1, rewardPoints: 0,
    }).returning();
    const [question] = await db.insert(schema.surveyQuestions).values({
      surveyId: survey.id, type: 'text', title: 'Protected', sortOrder: 0, config: { encrypted: true },
    }).returning();
    const [response] = await db.insert(schema.surveyResponses).values({
      surveyId: survey.id, respondentId: RESPONDENT_ID, status: 'submitted', submittedAt: new Date(),
    }).returning();
    const ciphertext = new CryptoService().encrypt('synthetic-answer');
    await db.insert(schema.responseAnswers).values({
      responseId: response.id, surveyId: survey.id, questionId: question.id, textAnswer: ciphertext,
    });
    const output = format === 'Json'
      ? JSON.stringify(await service.exportSurveyResponsesJson(survey.id, SURVEYOR_ID))
      : await service.exportSurveyResponsesCsv(survey.id, SURVEYOR_ID);
    expect(output.includes(ciphertext)).toBe(false);
    expect(output).toContain(ENCRYPTED_ANSWER_PLACEHOLDER);
  });

  it('keeps the 30-day trend aligned with accepted exports after rewards, grouped at Taipei midnight', async () => {
    const [survey] = await db.insert(schema.surveys).values({
      surveyorId: SURVEYOR_ID, title: 'Daily trend', status: 'published', targetCount: 10, rewardPoints: 10,
    }).returning();
    const statuses = ['submitted', 'submitted', 'pending_review', 'rejected', 'in_progress'] as const;
    const users = await db.insert(schema.users).values(statuses.map((_, i) => ({
      role: 'respondent' as const, email: `trend-${i}@test.local`, displayName: `Trend ${i}`,
    }))).returning();
    const day = 86_400_000;
    const yesterday = new Date(Date.now() - day + 8 * 3600_000).toISOString().slice(0, 10);
    const midnight = new Date(`${yesterday}T00:00:00+08:00`);
    const previous = new Date(Date.parse(yesterday) - day).toISOString().slice(0, 10);
    const [first] = await db.insert(schema.surveyResponses).values(statuses.map((status, i) => ({
      surveyId: survey.id, respondentId: users[i].id, status,
      submittedAt: i === 0 ? new Date(midnight.getTime() - 1) : midnight,
    }))).returning();

    const trend = () => service.getSurveyTrend(survey.id, SURVEYOR_ID);
    const before = await trend();
    expect(before).toHaveLength(30);
    expect(before.filter(row => row.count)).toEqual([{ date: previous, count: 1 }, { date: yesterday, count: 1 }]);
    await db.update(schema.surveyResponses).set({ status: 'rewarded' }).where(eq(schema.surveyResponses.id, first.id));
    const after = await trend();
    const exported = await service.exportSurveyResponsesJson(survey.id, SURVEYOR_ID);
    expect(after.filter(row => row.count)).toEqual(before.filter(row => row.count));
    expect(after.reduce((sum, row) => sum + row.count, 0)).toBe(exported.responses.length);
  });

  it('rejects other accounts across statistics, individual responses, sentiment inputs and both exports', async () => {
    for (const read of [
      () => service.getSurveyStats(SURVEY_ID, RESPONDENT_ID),
      () => service.getSurveyTrend(SURVEY_ID, RESPONDENT_ID),
      () => service.getRespondents(SURVEY_ID, RESPONDENT_ID),
      () => service.getTextAnswersForQuestion(SURVEY_ID, QUESTION_ID, RESPONDENT_ID),
      () => service.exportSurveyResponsesJson(SURVEY_ID, RESPONDENT_ID),
      () => service.exportSurveyResponsesCsv(SURVEY_ID, RESPONDENT_ID),
    ]) await expect(read()).rejects.toMatchObject({ status: 403 });
  });

  it('retains manual closure after a late audit downgrades a submitted response', async () => {
    const [survey] = await db.insert(schema.surveys).values({
      surveyorId: SURVEYOR_ID, title: 'Late audit', status: 'published', targetCount: 5,
      completedCount: 1, rewardPoints: 20,
    }).returning();
    const [response] = await db.insert(schema.surveyResponses).values({
      surveyId: survey.id, respondentId: RESPONDENT_ID, status: 'submitted', submittedAt: new Date(Date.now() - 2 * 3600_000),
    }).returning();
    const unlockSurveyBudget = vi.fn(async () => undefined);
    const sv = new SurveysService(db as unknown as AppDb, {} as never, {} as never,
      {unlockSurveyBudget} as unknown as WalletService, {sendSurveyAutoCloseNotification: async () => undefined} as unknown as NotificationsService);
    const audit = (service as unknown as { qualityAudit: QualityAuditService }).qualityAudit;
    const score = await audit.audit('sample', { fillDurationSeconds: 60 });
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const spy = vi.spyOn(audit, 'audit').mockImplementation(async () => { await gate; return score; });
    const pending = service.retryQualityAudit(response.id);
    await vi.waitFor(()=>expect(spy).toHaveBeenCalled());
    await sv.closeSurvey(survey.id, SURVEYOR_ID);
    const [before] = await db.select().from(schema.surveys).where(eq(schema.surveys.id, survey.id));
    release();
    await pending;
    spy.mockRestore();
    const [after] = await db.select().from(schema.surveys).where(eq(schema.surveys.id, survey.id));
    expect(unlockSurveyBudget).toHaveBeenCalledTimes(1);
    expect(after.completedCount).toBe(0);
    expect(before.status).toBe('closed');
    expect(after.status).toBe('closed');
  });
  it('reports audit failure to the admin', async () => {
    const [response] = await db.insert(schema.surveyResponses).values({
      surveyId: (await db.insert(schema.surveys).values({ surveyorId: SURVEYOR_ID, title: 'Failure' }).returning())[0].id, respondentId: RESPONDENT_ID, status: 'pending_review', submittedAt: new Date(),
    }).returning();
    const audit = (service as unknown as { qualityAudit: QualityAuditService }).qualityAudit;
    const spy = vi.spyOn(audit, 'audit').mockRejectedValueOnce(new Error('simulated audit error'));
    try {
      await expect(service.retryQualityAudit(response.id)).rejects.toThrow('品質審核未完成');
      expect(spy).toHaveBeenCalledWith(response.id, expect.anything(), { force: true });
    } finally { spy.mockRestore(); }
  });

  it.each(['expiresAt', 'autoCloseAt', 'autoCloseAfterN'] as const)(
    'does not reopen a full survey after %s and rejects late submissions even before the scheduler runs', async cutoff => {
      const [survey] = await db.insert(schema.surveys).values({
        surveyorId: SURVEYOR_ID, title: '截止保護', status: 'closed', completedCount: 1, targetCount: 1,
        [cutoff]: cutoff === 'autoCloseAfterN' ? 1 : new Date(Date.now() - 60000),
      }).returning();
      const [response] = await db.insert(schema.surveyResponses).values({
        surveyId: survey.id, respondentId: RESPONDENT_ID, status: 'submitted', submittedAt: new Date(Date.now() - 2 * 3600_000),
      }).returning();
      await service.retryQualityAudit(response.id);
      const [released] = await db.select().from(schema.surveys).where(eq(schema.surveys.id, survey.id));
      expect(released).toMatchObject({ status: 'closed', completedCount: 0 });
      const [question] = await db.insert(schema.surveyQuestions).values({
        surveyId: survey.id, type: 'text', title: '截止保護', sortOrder: 0,
      }).returning();
      await db.update(schema.surveys).set({ status: 'published', targetCount: 3, completedCount: 1 })
        .where(eq(schema.surveys.id, survey.id));
      await expect(service.getPublicSurvey(survey.id, SURVEYOR_ID)).rejects.toThrow('問卷不存在');
      expect((await service.getAvailableSurveys(SURVEYOR_ID)).some(s => s.id === survey.id)).toBe(false);
      expect(await service.getPublicSurvey(survey.id, RESPONDENT_ID)).toMatchObject({ alreadySubmitted: true, questions: [] });
      await expect(service.submitResponse(survey.id, SURVEYOR_ID, {
        answers: [{ questionId: question.id, textAnswer: 'ok' }],
      })).rejects.toThrow('不再開放填答');
    },
  );
});

describe('ResponsesService.submitResponse 防刷頻率限制 + 機器人封禁', () => {
  let client: PGlite;
  let db: ReturnType<typeof drizzle<typeof schema>>;
  let service: ResponsesService;

  const RID = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
  const SID_OWNER = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';

  function makeService(antiCheatScore: number) {
    const antiCheat = { evaluate: () => ({ score: antiCheatScore, flags: [] }) } as unknown as AntiCheatService;
    const wallet = { issueReward: vi.fn(async () => undefined) } as unknown as WalletService;
    const notifications = { create: vi.fn(async () => undefined), sendRespondentThankYou: vi.fn(async () => undefined) } as unknown as NotificationsService;
    const qualityAudit = { audit: async () => ({ finalScore: 90, status: 'passed', flags: [], signalScores: {}, llmScore: null, llmReasoning: null, llmEvidence: [], behaviorScore: 90 }) } as unknown as QualityAuditService;
    const reputation = { adjust: async () => undefined } as unknown as ReputationService;
    const spin = { grantChance: async () => undefined } as unknown as SpinService;
    const coupons = { issueForResponse: vi.fn(async () => undefined) } as unknown as CouponsService;
    return new ResponsesService(db as unknown as AppDb, antiCheat, wallet, coupons, notifications, qualityAudit, reputation, spin, new CryptoService());
  }

  beforeAll(async () => {
    client = new PGlite();
    await client.exec(FULL_SCHEMA_DDL);
    await client.exec(`
      INSERT INTO users (id, email, role, display_name) VALUES
        ('${RID}', 'farm@test.local', 'respondent', 'Farmer'),
        ('${SID_OWNER}', 'owner2@test.local', 'surveyor', 'Owner');
      INSERT INTO respondent_profiles (user_id) VALUES ('${RID}');
    `);
    // 建 14 份已上架問卷（各 1 題），id 用序號
    for (let i = 0; i < 14; i++) {
      const sid = `cccccccc-cccc-cccc-cccc-0000000000${String(i).padStart(2, '0')}`;
      const qid = `dddddddd-dddd-dddd-dddd-0000000000${String(i).padStart(2, '0')}`;
      await client.exec(`
        INSERT INTO surveys (id, surveyor_id, title, status, reward_points, target_count, completed_count, published_at)
        VALUES ('${sid}', '${SID_OWNER}', 'S${i}', 'published', 10, 100, 0, NOW());
        INSERT INTO survey_questions (id, survey_id, type, title, sort_order, is_required)
        VALUES ('${qid}', '${sid}', 'text', 'Q', 0, true);
      `);
    }
    db = drizzle(client, { schema });
  });

  afterAll(async () => { await client?.close(); });

  it('超過每小時上限（12 份）→ 第 13 份被擋下', async () => {
    service = makeService(10);
    // 直接塞 12 筆「最近一小時內」的已提交回答（surveys 0-11）
    for (let i = 0; i < 12; i++) {
      const sid = `cccccccc-cccc-cccc-cccc-0000000000${String(i).padStart(2, '0')}`;
      await client.exec(`INSERT INTO survey_responses (survey_id, respondent_id, status, submitted_at) VALUES ('${sid}', '${RID}', 'submitted', NOW());`);
    }
    // 第 13 份（survey 12）→ 應觸發每小時上限
    const sid12 = 'cccccccc-cccc-cccc-cccc-000000000012';
    await expect(
      service.submitResponse(sid12, RID, { answers: [{ questionId: 'dddddddd-dddd-dddd-dddd-000000000012', selectedOptionIds: ['x'] }] }),
    ).rejects.toThrow(/本小時填答已達上限/);
  });

  it('短時間多筆極快填答（anti-cheat>=50）→ 機器人封禁，擋下提交', async () => {
    // 清掉上一測試的回答，改塞 2 筆「最近 30 分鐘、anti_cheat_score>=50」
    await client.exec(`DELETE FROM survey_responses WHERE respondent_id='${RID}';`);
    await client.exec(`UPDATE respondent_profiles SET suspended_until=NULL WHERE user_id='${RID}';`);
    for (let i = 0; i < 2; i++) {
      const sid = `cccccccc-cccc-cccc-cccc-0000000000${String(i).padStart(2, '0')}`;
      await client.exec(`INSERT INTO survey_responses (survey_id, respondent_id, status, submitted_at, anti_cheat_score) VALUES ('${sid}', '${RID}', 'rejected', NOW(), 60);`);
    }
    // 本次也極快（score 60）→ 第 3 筆觸發封禁
    service = makeService(60);
    const sid13 = 'cccccccc-cccc-cccc-cccc-000000000013';
    await expect(
      service.submitResponse(sid13, RID, { answers: [{ questionId: 'dddddddd-dddd-dddd-dddd-000000000013', textAnswer: '這是一段足夠長的回答內容用於測試' }] }),
    ).rejects.toThrow(/自動化|機器人|暫停/);
    // 確認已寫入 suspended_until
    const prof = await db.select().from(schema.respondentProfiles).where(eq(schema.respondentProfiles.userId, RID));
    expect(prof[0].suspendedUntil).toBeTruthy();
  });
});

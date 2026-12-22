/**
 * Phase II.8: quality-audit DB short-circuit 整合測試
 *
 * 若 response.quality_score + quality_breakdown 已存在，audit() 應直接回
 * cached breakdown，不再跑規則式評分或 LLM 呼叫。
 *
 * 這個 test 確保：
 *  1. 已 audit 過的 response → DB_HIT，回 cached
 *  2. force:true → 略過 cache，重跑（不會直接驗最終結果，因為這條 path 會走 LLM；
 *     只驗「cache 沒被信任」這件事 — 透過 spy on ZaiClient 或 antiCheat）
 *  3. cache 不完整（缺欄位）→ fall through 重跑
 *  4. 未 audit 過（quality_score=null）→ 正常跑 pipeline
 */
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { drizzle } from 'drizzle-orm/pglite';
import { PGlite } from '@electric-sql/pglite';
import { eq } from 'drizzle-orm';
import { FULL_SCHEMA_DDL } from '../test-helpers/pglite-ddl';

delete process.env.ZAI_API_KEY; // 確保不會走 LLM
process.env.PII_ENCRYPTION_KEY = 'phase-ii8-test-pii-key';
process.env.PII_KDF_SALT = 'phase-ii8-salt';

import * as schema from '../db/schema';
import { CryptoService } from '../common/crypto.service';
import { ZaiClient, ZaiError } from '../ai-audit/zai.client';
import { AntiCheatService } from './anti-cheat.service';
import { QualityAuditService } from './quality-audit.service';

const RESPONSE_ID = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa1';
const SURVEY_ID = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbb1';
const RESPONDENT_ID = 'cccccccc-cccc-cccc-cccc-ccccccccccc1';
const SURVEYOR_ID = 'dddddddd-dddd-dddd-dddd-dddddddddd01';

describe('QualityAuditService DB short-circuit (Phase II.8)', () => {
  let client: PGlite;
  let db: ReturnType<typeof drizzle<typeof schema>>;
  let service: QualityAuditService;
  let antiCheatCallCount = 0;
  let antiCheat: AntiCheatService;

  beforeAll(async () => {
    client = new PGlite();
    await client.exec(FULL_SCHEMA_DDL);

    // 一個已 audit 過的 response（quality_score=85, status=passed）
    await client.exec(`
      INSERT INTO users (id, email, role, display_name) VALUES
        ('${SURVEYOR_ID}', 'bb@bb.bb', 'surveyor', 'bb'),
        ('${RESPONDENT_ID}', 'aa@aa.aa', 'respondent', 'aa');
      INSERT INTO surveys (id, surveyor_id, title, description) VALUES
        ('${SURVEY_ID}', '${SURVEYOR_ID}', '測試問卷', 'desc');
      INSERT INTO survey_questions (id, survey_id, type, title, sort_order) VALUES
        ('eeeeeeee-eeee-eeee-eeee-eeeeeeeeeee1', '${SURVEY_ID}', 'text', '請說明', 1);
      INSERT INTO survey_responses (id, survey_id, respondent_id, status, submitted_at,
        fill_duration_seconds, quality_score, quality_breakdown) VALUES
        ('${RESPONSE_ID}', '${SURVEY_ID}', '${RESPONDENT_ID}', 'rewarded', NOW(),
          120, 85,
          '{"behaviorScore":80,"signalScores":{"timing":90,"attentionCheck":null,"reverseConsistency":null,"textQuality":75,"choicePattern":80},"llmScore":88,"llmReasoning":"質量不錯","llmEvidence":[],"finalScore":85,"status":"passed","flags":[]}'::jsonb);
      INSERT INTO response_answers (response_id, survey_id, question_id, text_answer) VALUES
        ('${RESPONSE_ID}', '${SURVEY_ID}', 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeee1', '我覺得這份問卷很好');
    `);

    db = drizzle(client, { schema });
    const zai = new ZaiClient(); // 無 key，會 throw 若被呼叫
    const crypto = new CryptoService();
    antiCheat = new AntiCheatService();

    // 用 Proxy 替代 antiCheat 計數，避免直接賦值方法在 TS class instance 上的怪行為
    const realEvaluate = antiCheat.evaluate.bind(antiCheat);
    const counted = new Proxy(antiCheat, {
      get(target, prop, receiver) {
        if (prop === 'evaluate') {
          return (...args: Parameters<typeof realEvaluate>) => {
            antiCheatCallCount++;
            return realEvaluate(...args);
          };
        }
        return Reflect.get(target, prop, receiver);
      },
    });

    // ctor order: (db, zai, antiCheat, cryptoSvc) — see quality-audit.service.ts:67
    service = new QualityAuditService(db as never, zai, counted, crypto);
  });

  afterAll(async () => {
    await client?.close();
  });

  it('1. 已 audit 過的 response → DB_HIT，回 cached、antiCheat 沒被呼叫', async () => {
    antiCheatCallCount = 0;
    const result = await service.audit(RESPONSE_ID, { fillDurationSeconds: 120 });

    expect(result.finalScore).toBe(85);
    expect(result.status).toBe('passed');
    expect(result.behaviorScore).toBe(80);
    expect(antiCheatCallCount).toBe(0); // 短路成功的關鍵斷言
  });

  it('2. force:true → 略過 cache，會跑 pipeline（antiCheat 被呼叫）', async () => {
    antiCheatCallCount = 0;
    const result = await service.audit(
      RESPONSE_ID,
      { fillDurationSeconds: 120 },
      { force: true },
    );
    expect(antiCheatCallCount).toBe(1);
    expect(['passed', 'suspicious', 'rejected']).toContain(result.status);
  });

  it('3. cache 不完整（缺 finalScore）→ fall through 重跑', async () => {
    await db
      .update(schema.surveyResponses)
      .set({
        qualityBreakdown: {
          status: 'passed' as const,
          behaviorScore: 80,
          // 缺 finalScore
        } as never,
      })
      .where(eq(schema.surveyResponses.id, RESPONSE_ID));

    antiCheatCallCount = 0;
    const result = await service.audit(RESPONSE_ID, { fillDurationSeconds: 120 });
    expect(antiCheatCallCount).toBe(1);
    expect(result.finalScore).toBeGreaterThanOrEqual(0);
  });

  it('4. quality_score=null（未 audit）→ 正常跑 pipeline', async () => {
    const NEW_RESP = 'ffffffff-ffff-ffff-ffff-ffffffffffff';
    await client.exec(`
      INSERT INTO survey_responses (id, survey_id, respondent_id, status, submitted_at, fill_duration_seconds) VALUES
        ('${NEW_RESP}', '${SURVEY_ID}', '${SURVEYOR_ID}', 'submitted', NOW(), 60);
      INSERT INTO response_answers (response_id, survey_id, question_id, text_answer) VALUES
        ('${NEW_RESP}', '${SURVEY_ID}', 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeee1', '不錯');
    `);
    antiCheatCallCount = 0;
    const result = await service.audit(NEW_RESP, { fillDurationSeconds: 60 });
    expect(antiCheatCallCount).toBe(1);
    expect(result.finalScore).toBeGreaterThanOrEqual(0);
  });

  it('does not downgrade a normal response for taking the author’s estimated time', async () => {
    const score = (fillDurationSeconds: number) =>
      service.audit(RESPONSE_ID, { fillDurationSeconds }, { force: true });
    const [{ estimatedMinutes }] = await db.select().from(schema.surveys).where(eq(schema.surveys.id, SURVEY_ID));
    try {
      await db.update(schema.surveys).set({ estimatedMinutes: 2 }).where(eq(schema.surveys.id, SURVEY_ID));
      const normal = await score(140);
      expect(normal.signalScores.timing).toBe(100);
      expect(normal.status).toBe('passed');
      expect((await score(0)).signalScores.timing).toBe(0);
      expect((await score(360)).signalScores.timing).toBe(50);
      await db.update(schema.surveys).set({ estimatedMinutes: null }).where(eq(schema.surveys.id, SURVEY_ID));
      expect((await score(140)).signalScores.timing).toBe(50);
    } finally {
      await db.update(schema.surveys).set({ estimatedMinutes }).where(eq(schema.surveys.id, SURVEY_ID));
    }
  });

  it('honors the saved model only when ordinary response scoring needs AI', async () => {
    const zai = new ZaiClient();
    const chat = vi.spyOn(zai, 'jsonChat').mockResolvedValue({ sincerity_score: 80 });
    const audit = new QualityAuditService(db as never, zai, antiCheat, new CryptoService());
    vi.spyOn(audit as unknown as { weightedBehavior(): number }, 'weightedBehavior').mockReturnValue(60);
    const change = (aiReviewEnabled: boolean, aiReviewModel: 'glm-4.5-flash' | null) =>
      db.update(schema.surveys).set({ aiReviewEnabled, aiReviewModel }).where(eq(schema.surveys.id, SURVEY_ID));
    try {
      await change(true, 'glm-4.5-flash');
      await audit.audit(RESPONSE_ID, { fillDurationSeconds: 60 });
      expect(chat.mock.calls[0][2]?.model).toBe('glm-4.5-flash');
      await audit.audit(RESPONSE_ID, { fillDurationSeconds: 60 }, { force: true });
      expect(chat.mock.calls[1][2]?.model).toBe(zai.auditModel);
      await change(false, 'glm-4.5-flash');
      await audit.audit(RESPONSE_ID, { fillDurationSeconds: 60 });
      expect(chat).toHaveBeenCalledTimes(2);
    } finally {
      await change(true, null);
    }
  });

  it('performs a single quality judgment with the backup after a timeout', async () => {
    const zai = new ZaiClient();
    const chat = vi.spyOn(zai, 'jsonChat').mockRejectedValueOnce(new ZaiError('timeout', 'timeout', 1))
      .mockResolvedValueOnce({ sincerity_score: 80, recommendation: 'approve', summary: '回答清晰' });
    const audit = new QualityAuditService(db as never, zai, antiCheat, new CryptoService());
    vi.spyOn(audit as unknown as { weightedBehavior(): number }, 'weightedBehavior').mockReturnValue(60);
    try {
      await db.update(schema.surveys).set({ aiReviewEnabled: true, aiReviewModel: 'glm-4.7-flash' }).where(eq(schema.surveys.id, SURVEY_ID));
      const result = await audit.audit(RESPONSE_ID, { fillDurationSeconds: 60 });
      expect(result).toMatchObject({ llmScore: 80, finalScore: 72, llmModel: 'glm-4.5-flash', llmRequestedModel: 'glm-4.7-flash' });
      expect(chat.mock.calls.map(c => c[2]?.model)).toEqual(['glm-4.7-flash', 'glm-4.5-flash']);
    } finally {
      await db.update(schema.surveys).set({ aiReviewModel: null }).where(eq(schema.surveys.id, SURVEY_ID));
    }
  });

  it('uses visible timing and redacted choice labels instead of internal IDs for the judge', async () => {
    const zai = new ZaiClient();
    const chat = vi.spyOn(zai, 'jsonChat').mockResolvedValue({ sincerity_score: 80 });
    const audit = new QualityAuditService(db as never, zai, antiCheat, new CryptoService());
    chat.mockResolvedValueOnce({ sincerity_score: 80, summary: '聯絡 user@example.test', evidence: ['Q4 0912-345-678'] });
    const verdict = await audit['callHolisticJudge']({
      model: 'glm-4.5-flash',
      survey: { title: '飲品 0912-345-678', description: 'shop@example.test', estimatedMinutes: 2 },
      totalQuestions: 8,
      questions: [
        { id: 'name', number: 4, title: '請輸入姓名', type: 'text' },
        { id: 'drink', number: 1, title: '飲品', type: 'multiple_choice' },
        { id: 'again', number: 2, title: '再購', type: 'single_choice' },
        { id: 'why', number: 3, title: '理由', type: 'text' },
      ],
      options: [{ questionId: 'drink', id: 'internal-id', label: '拿鐵 abc@example.test' }],
      answers: [
        { questionId: 'name', selectedOptionIds: null, ratingValue: null, textAnswer: '林測試' },
        { questionId: 'drink', selectedOptionIds: ['internal-id'], ratingValue: null, textAnswer: '少糖' },
        { questionId: 'again', selectedOptionIds: ['no'], ratingValue: null, textAnswer: null },
        { questionId: 'why', selectedOptionIds: null, ratingValue: null, textAnswer: '甲'.repeat(195) + ' hello@example.test' },
      ],
      behavior: { fillDurationSeconds: 70 }, behaviorScore: 65,
    });
    expect(chat.mock.calls[0][2]?.model).toBe('glm-4.5-flash');
    const prompt = chat.mock.calls[0][1];
    expect(prompt).toContain('60 秒');
    expect(prompt).toContain('拿鐵');
    expect(prompt).toContain('少糖');
    expect(prompt).toContain('答: 否');
    expect(prompt).not.toMatch(/internal-id|0912|@example|hell|林測試/);
    expect(verdict).toMatchObject({ summary: '聯絡 [已遮蔽]', evidence: ['Q4 [已遮蔽]'] });
  });

  it('excludes unanswerable attention checks without excusing wrong or missing valid answers', () => {
    const check = (id: string, correctValue: string, variant?: string) => ({
      id, type: 'single_choice', config: { isAttentionCheck: true, correctValue, variant },
    });
    const answer = (questionId: string, ...selectedOptionIds: string[]) =>
      ({ questionId, selectedOptionIds, textAnswer: null });
    const options = [
      { questionId: 'floor', id: 'first', label: '一樓' },
      { questionId: 'floor', id: 'second', label: '二樓' },
      { questionId: 'other', id: 'third', label: '三樓' },
    ];
    const score = service['scoreAttentionChecks'].bind(service);
    const stale = check('floor', '三樓');
    const valid = check('floor', ' 二樓 ');
    expect(score([stale], [answer('floor', 'second')], options)).toBeNull();
    expect(score([valid], [answer('floor', 'second')], options)).toBe(100);
    expect(score([valid], [answer('floor', 'first')], options)).toBe(0);
    expect(score([valid], [], options)).toBe(0);
    expect(score([valid], [answer('floor', 'second', 'unknown')], options)).toBe(0);
    expect(score([check('floor', '')], [], options)).toBeNull();
    expect(score([{ ...valid, type: 'rating' }], [], options)).toBeNull();
    const text = { ...valid, type: 'text' };
    expect(score([text], [{ ...answer('floor'), textAnswer: '二樓' }], options)).toBe(100);
    expect(score([{ ...text, config: { ...text.config, encrypted: true } }], [], options)).toBeNull();
    const multi = { ...valid, type: 'multiple_choice' };
    expect(score([multi], [answer('floor', 'second')], options)).toBe(100);
    expect(score([multi], [answer('floor', 'first', 'second')], options)).toBe(0);
    const twoRequired = { ...multi, config: { ...multi.config, minSelectedChoices: 2 } };
    expect(score([twoRequired], [answer('floor', 'first', 'second')], options)).toBeNull();
    expect(score([{ ...text, config: { ...text.config, inputType: 'date' } }], [], options)).toBeNull();
    expect(score([{ ...text, config: { ...text.config, maxLength: 1 } }], [], options)).toBeNull();
    const binary = check('confirm', '否', 'yes_no');
    expect(score([stale, binary], [answer('confirm', 'no')], options)).toBe(100);
    expect(score([binary], [answer('confirm', 'yes')], options)).toBe(0);
    expect(score([valid, binary], [answer('floor', 'first'), answer('confirm', 'no')], options)).toBe(50);
  });

  it.each([
    { config: { variant: 'nps' }, forward: 10, reverse: 1, expected: 100 },
    { config: { variant: 'nps' }, forward: 0, reverse: 1, expected: 0 },
    { config: { variant: 'slider', scaleStart: 20, maxRating: 80, step: 5 }, forward: 65, reverse: 2, expected: 100 },
    { config: { variant: 'slider', scaleStart: 20, maxRating: 80, step: 5 }, forward: 50, reverse: 2, expected: 75 },
  ])('scores $config.variant at $forward against a reverse 1–5 rating of $reverse', async ({
    config, forward, reverse, expected,
  }) => {
    const [survey] = await db.insert(schema.surveys).values({
      surveyorId: SURVEYOR_ID, title: '跨量尺反向題', aiReviewEnabled: false,
    }).returning();
    const surveyId = survey.id;
    const [a, b] = await db.insert(schema.surveyQuestions).values([
      { surveyId, type: 'rating', title: '滿意程度', sortOrder: 0, config },
      { surveyId, type: 'rating', title: '不滿程度', sortOrder: 1, config: { maxRating: 5, reverseOfIndex: 0 } },
    ]).returning();
    const [response] = await db.insert(schema.surveyResponses).values({
      surveyId, respondentId: RESPONDENT_ID, status: 'submitted',
    }).returning();
    await db.insert(schema.responseAnswers).values([
      { surveyId, responseId: response.id, questionId: a.id, ratingValue: forward },
      { surveyId, responseId: response.id, questionId: b.id, ratingValue: reverse },
    ]);
    const result = await service.audit(response.id, { fillDurationSeconds: 10 });
    expect(result.signalScores.reverseConsistency).toBe(expected);
  });

  it.each([
    { reference: 2, expected: 100 }, // Q3 in the editor, even after skipping Q2
    { reference: 20, expected: 100 }, // legacy sortOrder
    { reference: 'id', expected: 100 },
    { reference: 1, expected: null }, // skipped Q2 with a stale answer
    { reference: 2, skippedOrder: 2, expected: null }, // a hidden legacy target takes precedence over Q3
    { reference: 30, expected: null }, // a question cannot corroborate itself
  ])('scores reverse reference $reference as $expected after skipping a sparse survey question', async ({
    reference, skippedOrder = 10, expected,
  }) => {
    const [survey] = await db.insert(schema.surveys).values({
      surveyorId: SURVEYOR_ID, title: '跳題後的反向題', aiReviewEnabled: false,
    }).returning();
    const surveyId = survey.id;
    const [trigger, skipped, forward] = await db.insert(schema.surveyQuestions).values([
      { surveyId, type: 'rating', title: '分流', sortOrder: 0,
        config: { skipLogic: [{ selectedRating: 4, skipToQuestionIndex: 2 }] } },
      { surveyId, type: 'rating', title: '略過', sortOrder: skippedOrder },
      { surveyId, type: 'rating', title: '滿意程度', sortOrder: 20 },
    ]).returning();
    const [reverse] = await db.insert(schema.surveyQuestions).values({
      surveyId, type: 'rating', title: '不滿程度', sortOrder: 30,
      config: reference === 'id' ? { reverseOf: forward.id } : { reverseOfIndex: reference },
    }).returning();
    const [response] = await db.insert(schema.surveyResponses).values({
      surveyId, respondentId: RESPONDENT_ID, status: 'submitted',
    }).returning();
    const ids = { surveyId, responseId: response.id };
    await db.insert(schema.responseAnswers).values([
      { ...ids, questionId: trigger.id, ratingValue: 4 },
      { ...ids, questionId: skipped.id, ratingValue: 1 },
      { ...ids, questionId: forward.id, ratingValue: 5 },
      { ...ids, questionId: reverse.id, ratingValue: 1 },
    ]);
    const result = await service.audit(response.id, { fillDurationSeconds: 12 });
    expect(result.signalScores.reverseConsistency).toBe(expected);
  });

  it('does not penalize a complete ranking after converting a single-choice attention check', async () => {
    const [survey] = await db.insert(schema.surveys).values({
      surveyorId: SURVEYOR_ID, title: '排序', aiReviewEnabled: false,
    }).returning();
    const surveyId = survey.id;
    const [rank] = await db.insert(schema.surveyQuestions).values({
      surveyId, type: 'multiple_choice', title: '依偏好排列', sortOrder: 0, isRequired: true,
      config: { variant: 'ranking', isAttentionCheck: true, correctValue: '甲' },
    }).returning();
    const choices = await db.insert(schema.questionOptions).values(['甲', '乙'].map((label, sortOrder) => ({
      questionId: rank.id, label, sortOrder,
    }))).returning();
    const [response] = await db.insert(schema.surveyResponses).values({
      surveyId, respondentId: RESPONDENT_ID, status: 'submitted',
    }).returning();
    await db.insert(schema.responseAnswers).values({
      surveyId, responseId: response.id, questionId: rank.id, selectedOptionIds: choices.map(o => o.id),
    });
    const review = () => service.audit(response.id, { fillDurationSeconds: 25 });
    expect(await review()).toMatchObject({ status: 'passed', signalScores: { attentionCheck: null } });
    // A real check in the same form still counts, independently of the ranking.
    const [check] = await db.insert(schema.surveyQuestions).values({
      surveyId, type: 'text', title: '請填入 2', sortOrder: 1, isRequired: true,
      config: { isAttentionCheck: true, correctValue: '2' },
    }).returning();
    await db.insert(schema.responseAnswers).values({
      surveyId, responseId: response.id, questionId: check.id, textAnswer: '2',
    });
    expect((await review()).signalScores.attentionCheck).toBe(100);
    await db.update(schema.responseAnswers).set({ textAnswer: '3' }).where(eq(schema.responseAnswers.questionId, check.id));
    expect((await review()).signalScores.attentionCheck).toBe(0);
  });

  it('scores short instruction answers once and sends ambiguous responses to the saved model', async () => {
    const zai = new ZaiClient();
    const chat = vi.spyOn(zai, 'jsonChat');
    const audit = new QualityAuditService(db as never, zai, antiCheat, new CryptoService());
    const [survey] = await db.insert(schema.surveys).values({
      surveyorId: SURVEYOR_ID, title: '閱讀理解', estimatedMinutes: 1, aiReviewEnabled: true,
      aiReviewModel: 'glm-4.7-flash',
    }).returning();
    const [question] = await db.insert(schema.surveyQuestions).values({
      surveyId: survey.id, type: 'text', title: '請輸入 2', sortOrder: 0,
      config: { isAttentionCheck: true, correctValue: '2' },
    }).returning();
    const [response] = await db.insert(schema.surveyResponses).values({
      surveyId: survey.id, respondentId: RESPONDENT_ID, status: 'submitted',
    }).returning();
    await db.insert(schema.responseAnswers).values({
      responseId: response.id, surveyId: survey.id, questionId: question.id, textAnswer: '2',
    });
    const run = () => audit.audit(response.id, { fillDurationSeconds: 25 });
    expect(await run()).toMatchObject({
      status: 'passed', llmScore: null, flags: [],
      signalScores: { attentionCheck: 100, textQuality: 70, choicePattern: 100 },
    });
    expect(chat).not.toHaveBeenCalled();

    await db.update(schema.responseAnswers).set({ textAnswer: '3' })
      .where(eq(schema.responseAnswers.responseId, response.id));
    chat.mockResolvedValueOnce({ sincerity_score: 60, recommendation: 'manual_review' });
    expect(await run()).toMatchObject({
      behaviorScore: 62, llmScore: 60, finalScore: 61, status: 'suspicious',
      signalScores: { attentionCheck: 0 },
    });
    expect(chat.mock.calls[0][2]?.model).toBe('glm-4.7-flash');
    await db.update(schema.surveys).set({ aiReviewModel: 'glm-4.5-flash' })
      .where(eq(schema.surveys.id, survey.id));
    const rejection={ sincerity_score: 15, recommendation: 'reject', confidence:95,evidence:['Q1 內容與指定值不符'] };
    chat.mockResolvedValueOnce(rejection).mockResolvedValueOnce(rejection);
    // Even unanimous rejection based solely on one check is not independent evidence.
    expect(await run()).toMatchObject({ finalScore: 34, status: 'suspicious',secondReview:{model:'glm-4.7-flash',outcome:'insufficient'} });
    expect(chat.mock.calls[2][2]).toMatchObject({model:'glm-4.7-flash', maxRetries:0,cache:false});
    expect(chat.mock.calls[2][1]).toBe(chat.mock.calls[1][1]);
    for (const [second,outcome] of [[{...rejection,recommendation:'approve'},'disagreed'],
      [{...rejection,evidence:['Q99 答案錯誤']},'insufficient'],[{...rejection,confidence:70},'insufficient']] as const) {
      chat.mockResolvedValueOnce(rejection).mockResolvedValueOnce(second);
      expect(await run()).toMatchObject({status:'suspicious',secondReview:{outcome}});
    }
    chat.mockResolvedValueOnce(rejection).mockRejectedValueOnce(new Error('timeout'));
    expect(await run()).toMatchObject({status:'suspicious',secondReview:{outcome:'unavailable'}});
    for (const signal of [{confidence:79,evidence:['Q1 內容與指定值不符']},{confidence:98,evidence:['Q1']},{confidence:98},{}]) {
      chat.mockResolvedValueOnce({sincerity_score:15,recommendation:'reject',...signal});
      expect(await run()).toMatchObject({status:'suspicious',originalVerdict:'suspicious',promptVersion:'1.1.0'});
    }
    expect(chat.mock.calls[1][2]?.model).toBe('glm-4.5-flash');
    expect(chat).toHaveBeenCalledTimes(15);
    const [meaningful] = await db.insert(schema.surveyQuestions).values({
      surveyId: survey.id, type:'text',title:'有什麼建議？',sortOrder:1,config:{},
    }).returning();
    await db.insert(schema.responseAnswers).values({
      responseId:response.id,surveyId:survey.id,questionId:meaningful.id,textAnswer:'多開幾班車',
    });
    chat.mockResolvedValueOnce(rejection).mockResolvedValueOnce(rejection);
    expect(await run()).toMatchObject({status:'suspicious',secondReview:{outcome:'insufficient'}});
    await db.delete(schema.responseAnswers).where(eq(schema.responseAnswers.questionId,meaningful.id));
    await db.delete(schema.surveyQuestions).where(eq(schema.surveyQuestions.id,meaningful.id));
    await db.update(schema.surveys).set({ aiReviewEnabled: false })
      .where(eq(schema.surveys.id, survey.id));
    expect(await run()).toMatchObject({ finalScore: 62, status: 'suspicious', llmScore: null });
    expect(chat).toHaveBeenCalledTimes(17);

    await db.update(schema.surveys).set({ aiReviewEnabled: true, aiReviewModel: 'glm-4.7-flash' })
      .where(eq(schema.surveys.id, survey.id));
    chat.mockResolvedValueOnce({ sincerity_score: '' }).mockResolvedValueOnce({
      sincerity_score: 100, recommendation: 'approve',
    });
    expect(await run()).toMatchObject({
      llmRequestedModel: 'glm-4.7-flash', llmModel: 'glm-4.5-flash', llmScore: 100, status: 'suspicious',
    });
    chat.mockResolvedValueOnce({ sincerity_score: 1, recommendation: 'reject', evidence: ['Q99 錯答'] });
    expect(await run()).toMatchObject({ llmScore: null, status: 'suspicious', llmEvidence: [] });
    chat.mockResolvedValue({ sincerity_score: 300, recommendation: 'reject' });
    expect(await run()).toMatchObject({
      llmScore: null, status: 'suspicious', flags: expect.arrayContaining([expect.stringContaining('無法完成評分')]),
    });
  });

  it('does not penalize optional blanks in timing, completion, text or AI review', async () => {
    const zai = new ZaiClient();
    const chat = vi.spyOn(zai, 'jsonChat').mockResolvedValue({ sincerity_score: 75 });
    const audit = new QualityAuditService(db as never, zai, antiCheat, new CryptoService());
    const [survey] = await db.insert(schema.surveys).values({
      surveyorId: SURVEYOR_ID, title: '咖啡', estimatedMinutes: 1, aiReviewEnabled: true,
    }).returning();
    const [blank, score, , matrix] = await db.insert(schema.surveyQuestions).values([
      { surveyId: survey.id, type: 'text', title: '附註', sortOrder: 0, isRequired: false },
      { surveyId: survey.id, type: 'rating', title: '給分', sortOrder: 1 },
      { surveyId: survey.id, type: 'text', title: '額外建議', sortOrder: 2, isRequired: false },
      { surveyId: survey.id, type: 'matrix', title: '選填矩陣', sortOrder: 3, isRequired: false,
        config: { matrix: { rows: ['環境'], columns: ['好'], multiple: true } } },
    ]).returning();
    const [response] = await db.insert(schema.surveyResponses).values({
      surveyId: survey.id, respondentId: RESPONDENT_ID, status: 'submitted',
    }).returning();
    const ids = { surveyId: survey.id, responseId: response.id };
    await db.insert(schema.responseAnswers).values([
      { ...ids, questionId: score.id, ratingValue: 0 },
      { ...ids, questionId: blank.id, textAnswer: '  ' },
      { ...ids, questionId: matrix.id, textAnswer: JSON.stringify({ 環境: { 好: false } }) },
    ]);
    const run = () => audit.audit(response.id, { fillDurationSeconds: 12 });
    expect(await run()).toMatchObject({
      status: 'passed', flags: [], llmScore: null,
      signalScores: { textQuality: 70, timing: 100, choicePattern: 100 },
    });
    expect(chat).not.toHaveBeenCalled();
    vi.spyOn(audit as unknown as { weightedBehavior(): number }, 'weightedBehavior').mockReturnValue(60);
    await run();
    expect(chat.mock.calls[0][1]).toContain('Q2 (rating): 給分');
    expect(chat.mock.calls[0][1]).not.toMatch(/附註|額外建議|選填矩陣|未答/);
    await db.update(schema.responseAnswers).set({ textAnswer: '偏好產地與焙度標示詳細的中焙咖啡' })
      .where(eq(schema.responseAnswers.questionId, blank.id));
    expect((await run()).signalScores.textQuality).toBe(100);
    expect(chat.mock.calls[1][1]).toContain('Q1 (text): 附註');
  });

  it.each([
    { action: 'show', condition: 'eq', value: '1' },
    { action: 'hide', condition: 'lte', value: '0' },
    { action: 'skip', condition: 'lt', value: '1' },
  ] as const)('respects legacy $action rules in quality checks and forced AI review', async rule => {
    const [survey] = await db.insert(schema.surveys).values({
      surveyorId: SURVEYOR_ID, title: '分流', aiReviewEnabled: false,
    }).returning();
    const surveyId = survey.id;
    const [trigger, check, last] = await db.insert(schema.surveyQuestions).values([
      { surveyId, type: 'rating', title: '推薦', sortOrder: 0, isRequired: true, config: { variant: 'nps' } },
      { surveyId, type: 'text', title: '請輸入 2', sortOrder: 10, isRequired: true,
        config: { isAttentionCheck: true, correctValue: '2' } },
      { surveyId, type: 'rating', title: '評價', sortOrder: 20, isRequired: true },
    ]).returning();
    await db.insert(schema.surveyLogicRules).values({
      ...rule, surveyId, triggerQuestionId: trigger.id, targetQuestionId: rule.action === 'skip' ? last.id : check.id,
    });
    const [response] = await db.insert(schema.surveyResponses).values({
      surveyId, respondentId: RESPONDENT_ID, status: 'submitted',
    }).returning();
    const ids = { surveyId, responseId: response.id };
    await db.insert(schema.responseAnswers).values([
      { ...ids, questionId: trigger.id, ratingValue: 0 },
      { ...ids, questionId: last.id, ratingValue: 4 },
    ]);
    const zai = new ZaiClient();
    const chat = vi.spyOn(zai, 'jsonChat').mockResolvedValue({ sincerity_score: 68 });
    const audit = new QualityAuditService(db as never, zai, antiCheat, new CryptoService());
    const run = (force = false) => audit.audit(response.id, { fillDurationSeconds: 25 }, { force });
    expect(await run()).toMatchObject({ status: 'passed', signalScores: { attentionCheck: null, choicePattern: 100 } });
    const weight = vi.spyOn(audit as unknown as { weightedBehavior(): number }, 'weightedBehavior').mockReturnValue(60);
    await run(true);
    expect(chat.mock.calls[0][1]).toContain('Q3 (rating): 評價');
    expect(chat.mock.calls[0][1]).not.toMatch(/Q2 |請輸入 2/);
    weight.mockRestore();

    // The opposite branch must still score a visible check.
    await db.update(schema.responseAnswers).set({ ratingValue: 1 }).where(eq(schema.responseAnswers.questionId, trigger.id));
    await db.insert(schema.responseAnswers).values({ ...ids, questionId: check.id, textAnswer: '3' });
    expect((await run()).signalScores.attentionCheck).toBe(0);
    await db.update(schema.responseAnswers).set({ textAnswer: '2' }).where(eq(schema.responseAnswers.questionId, check.id));
    expect((await run()).signalScores.attentionCheck).toBe(100);
  });

  it.each(['standard', 'mutual'] as const)(
    'excludes mismatched survey IDs from %s routing, scoring and AI review', async type => {
      const [survey] = await db.insert(schema.surveys).values({
        surveyorId: SURVEYOR_ID, title: '資料隔離', type, aiReviewEnabled: true,
      }).returning();
      const surveyId = survey.id;
      const [trigger, check, comment, last] = await db.insert(schema.surveyQuestions).values([
        { surveyId, type: 'rating', title: '選填分流', sortOrder: 0, isRequired: false,
          config: { skipLogic: [{ selectedRating: 4, skipToQuestionIndex: 2 }] } },
        { surveyId, type: 'text', title: '請填入 2', sortOrder: 1, isRequired: true,
          config: { isAttentionCheck: true, correctValue: '2' } },
        { surveyId, type: 'text', title: '選填建議', sortOrder: 2, isRequired: false },
        { surveyId, type: 'rating', title: '體驗評分', sortOrder: 3, isRequired: true },
      ]).returning();
      const [response] = await db.insert(schema.surveyResponses).values({
        surveyId, respondentId: RESPONDENT_ID, status: 'submitted',
      }).returning();
      const responseId = response.id;
      // Two rows refer to the right response and questions but carry another survey's ID.
      await db.insert(schema.responseAnswers).values([
        { responseId, surveyId: SURVEY_ID, questionId: trigger.id, ratingValue: 4 },
        { responseId, surveyId, questionId: check.id, textAnswer: '2' },
        { responseId, surveyId: SURVEY_ID, questionId: comment.id, textAnswer: 'unrelated-answer' },
        { responseId, surveyId, questionId: last.id, ratingValue: 5 },
      ]);
      const zai = new ZaiClient();
      const chat = vi.spyOn(zai, 'jsonChat').mockResolvedValue({ sincerity_score: 68 });
      const audit = new QualityAuditService(db as never, zai, antiCheat, new CryptoService());
      const behavior = { fillDurationSeconds: 10 };
      expect.soft((await audit.audit(responseId, behavior)).signalScores).toMatchObject({
        attentionCheck: 100, textQuality: 70,
      });
      vi.spyOn(audit as unknown as { weightedBehavior(): number }, 'weightedBehavior').mockReturnValue(60);
      chat.mockClear();
      await audit.audit(responseId, behavior, { force: true });
      const prompt = chat.mock.calls[0][1];
      expect.soft(prompt).not.toMatch(/unrelated-answer|選填分流|選填建議/);
      expect(prompt).toContain('Q2 (text): 請填入 2');
      expect(prompt).toContain('Q4 (rating): 體驗評分');
    },
  );

  it('mixed skip rules keep a visible attention check in the audit after skipping its legacy trigger', async () => {
    const [survey] = await db.insert(schema.surveys).values({
      surveyorId: SURVEYOR_ID, title: '混用跳題', aiReviewEnabled: false,
    }).returning();
    const surveyId = survey.id;
    const [first, middle, check] = await db.insert(schema.surveyQuestions).values([
      { surveyId, type: 'rating', title: '評分', sortOrder: 0, isRequired: true,
        config: { skipLogic: [{ selectedRating: 4, skipToQuestionIndex: 2 }] } },
      { surveyId, type: 'text', title: '說明', sortOrder: 10, isRequired: false },
      { surveyId, type: 'text', title: '請輸入 2', sortOrder: 20, isRequired: true,
        config: { isAttentionCheck: true, correctValue: '2' } },
    ]).returning();
    await db.insert(schema.surveyLogicRules).values({
      surveyId, triggerQuestionId: middle.id, targetQuestionId: check.id, action: 'show', condition: 'is_not_empty',
    });
    const [response] = await db.insert(schema.surveyResponses).values({
      surveyId, respondentId: RESPONDENT_ID, status: 'submitted',
    }).returning();
    const ids = { surveyId, responseId: response.id };
    await db.insert(schema.responseAnswers).values([
      { ...ids, questionId: first.id, ratingValue: 4 },
      { ...ids, questionId: check.id, textAnswer: '3' },
    ]);
    const review = () => service.audit(response.id, { fillDurationSeconds: 25 });
    expect((await review()).signalScores.attentionCheck).toBe(0);
    await db.update(schema.responseAnswers).set({ textAnswer: '2' }).where(eq(schema.responseAnswers.questionId, check.id));
    expect((await review()).signalScores.attentionCheck).toBe(100);
    // When the optional question becomes visible but empty, its show condition
    // hides the check. Even a stale incorrect value must not count against anyone.
    await db.update(schema.responseAnswers).set({ textAnswer: '3' }).where(eq(schema.responseAnswers.questionId, check.id));
    await db.update(schema.responseAnswers).set({ ratingValue: 2 }).where(eq(schema.responseAnswers.questionId, first.id));
    expect((await review()).signalScores.attentionCheck).toBeNull();
    await db.update(schema.surveys).set({ type: 'mutual' }).where(eq(schema.surveys.id, surveyId));
    expect((await review()).signalScores.attentionCheck).toBeNull();
  });

  it('uses saved visibility for encrypted legacy triggers without decrypting or hiding a real check', async () => {
    const [survey] = await db.insert(schema.surveys).values({
      surveyorId: SURVEYOR_ID, title: '分流', aiReviewEnabled: false,
    }).returning();
    const surveyId = survey.id;
    const [source, shown, hidden] = await db.insert(schema.surveyQuestions).values([
      { surveyId, type: 'text', title: '代碼', sortOrder: 0, isRequired: true, config: { encrypted: true } },
      ...[1, 2].map(sortOrder => ({ surveyId, type: 'text' as const, title: '請輸入 2', sortOrder, isRequired: true,
        config: { isAttentionCheck: true, correctValue: '2' } })),
    ]).returning();
    const rule = { surveyId, triggerQuestionId: source.id, condition: 'eq' as const, value: 'A' };
    await db.insert(schema.surveyLogicRules).values([
      { ...rule, action: 'show', targetQuestionId: shown.id },
      { ...rule, action: 'hide', targetQuestionId: hidden.id },
    ]);
    const [response] = await db.insert(schema.surveyResponses).values({
      surveyId, respondentId: RESPONDENT_ID, status: 'submitted',
    }).returning();
    const crypto = new CryptoService();
    const decrypt = vi.spyOn(crypto, 'decrypt');
    const ids = { surveyId, responseId: response.id };
    await db.insert(schema.responseAnswers).values([
      { ...ids, questionId: source.id, textAnswer: crypto.encrypt('A') },
      { ...ids, questionId: shown.id, textAnswer: '2' },
    ]);
    const audit = new QualityAuditService(db as never, new ZaiClient(), antiCheat, crypto);
    const result = await audit.audit(response.id, { fillDurationSeconds: 25 });
    expect(result.signalScores.attentionCheck).toBe(100);
    expect(decrypt).not.toHaveBeenCalled();
  });

  it('excludes skipped questions and protects encrypted text in quality scoring', async () => {
    const original = 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeee1';
    await client.exec(`
      UPDATE survey_questions SET type='rating', config='{"skipLogic":[{"selectedRating":4,"skipToQuestionIndex":2}]}' WHERE id='${original}';
      UPDATE response_answers SET text_answer=NULL, rating_value=4 WHERE response_id='${RESPONSE_ID}';
      INSERT INTO survey_questions (id,survey_id,type,title,sort_order,config) VALUES
        ('eeeeeeee-eeee-eeee-eeee-eeeeeeeeeee2','${SURVEY_ID}','text','Hidden',2,'{"isAttentionCheck":true}'),
        ('eeeeeeee-eeee-eeee-eeee-eeeeeeeeeee3','${SURVEY_ID}','text','Protected',3,'{"encrypted":true}');
      INSERT INTO response_answers (response_id,survey_id,question_id,text_answer)
        VALUES ('${RESPONSE_ID}','${SURVEY_ID}','eeeeeeee-eeee-eeee-eeee-eeeeeeeeeee3','synthetic-private-text');
    `);
    const spy = vi.spyOn(antiCheat, 'evaluate');
    const audit = new QualityAuditService(db as never, new ZaiClient(), antiCheat, new CryptoService());
    const result = await audit.audit(RESPONSE_ID, { fillDurationSeconds: 15 }, { force: true });
    expect(spy.mock.calls[0][1]).toBe(2);
    expect(JSON.stringify(spy.mock.calls)).not.toContain('synthetic-private-text');
    expect(result.signalScores.attentionCheck).toBeNull();
    expect(result.signalScores.textQuality).toBe(70);
    spy.mockRestore();

    const zai = new ZaiClient();
    const chat = vi.spyOn(zai, 'jsonChat').mockResolvedValue({ sincerity_score: 68 });
    const judge = new QualityAuditService(db as never, zai, antiCheat, new CryptoService());
    vi.spyOn(judge as unknown as { weightedBehavior(): number }, 'weightedBehavior').mockReturnValue(60);
    await judge.audit(RESPONSE_ID, { fillDurationSeconds: 15 }, { force: true });
    expect(chat.mock.calls[0][1]).toContain('Q3 (text): Protected');
    expect(chat.mock.calls[0][1]).not.toMatch(/Q2 |Hidden|synthetic-private-text/);
  });
});

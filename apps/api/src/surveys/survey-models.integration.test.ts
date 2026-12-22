import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { eq } from 'drizzle-orm';
import * as schema from '../db/schema';
import type { AppDb } from '../db';
import { FULL_SCHEMA_DDL } from '../test-helpers/pglite-ddl';
import { AiAuditService } from '../ai-audit/ai-audit.service';
import { ZaiError, type ZaiClient } from '../ai-audit/zai.client';
import { DEFAULT_SURVEY_MODEL, DesignModelQuery, reviewModel, SURVEY_MODELS } from '../ai/survey-models';
import { CreateSurveySchema } from './dto/create-survey.dto';
import { AiDraftSchema } from './dto/ai-draft.dto';
import { RegenerateQuestionSchema } from './dto/ai-regenerate.dto';
import { UpdateSurveySchema } from './dto/update-survey.dto';
import { SurveysService } from './surveys.service';

const owner = '22222222-2222-4222-8222-222222222222';
const topic = '咖啡店滿意度';
const question = { type: 'text', title: '建議' };
const check = { insertAfterIndex: 2, event: '咖啡品鑑會', detail: 'room' };
const preReview = {
  summaryForSurveyor: '問題清楚', score: 85, decision: 'approve', estimatedCompletionRate: 90,
  redFlags: [], warnings: [], compliments: [], hasAntiCheatMechanism: false,
};

describe('survey model selection', () => {
  const client = new PGlite();
  const db = drizzle(client, { schema }) as unknown as AppDb;
  const jsonChat = vi.fn();
  function createServices() {
    const zai = { jsonChat, auditModel: 'platform' } as unknown as ZaiClient;
    const audit = new AiAuditService(db, zai, { create: vi.fn() } as never);
    return { audit, service: new SurveysService(db, zai, audit, {} as never, {} as never) };
  }
  let { audit, service } = createServices();
  beforeEach(() => {
    // Provider health is scoped to the client, not to unrelated test scenarios.
    jsonChat.mockReset();
    ({ audit, service } = createServices());
  });
  let id: string;

  beforeAll(async () => {
    await client.exec(FULL_SCHEMA_DDL);
    await client.exec(`INSERT INTO users (id, email, role, display_name)
      VALUES ('${owner}', 'models@example.test', 'surveyor', 'Tester')`);
    const created = await service.create(owner, CreateSurveySchema.parse({
      title: topic, aiReviewModel: 'glm-4.5-flash',
      questions: Array.from({ length: 5 }, (_, i) => ({ ...question, title: '問題 ' + i, sortOrder: i })),
    }));
    expect(created.aiReviewModel).toBe('glm-4.5-flash');
    id = created.id;
  });
  afterAll(() => client.close());

  it('rejects unsupported models for every client input', () => {
    const model = 'glm-4.7-flashx';
    expect(DesignModelQuery.parse({}).model).toBe(DEFAULT_SURVEY_MODEL);
    expect(DesignModelQuery.safeParse({ model }).success).toBe(false);
    expect(AiDraftSchema.safeParse({ topic, model }).success).toBe(false);
    expect(RegenerateQuestionSchema.safeParse({ topic, currentTitle: '題目', model }).success).toBe(false);
    expect(UpdateSurveySchema.safeParse({ aiReviewModel: model }).success).toBe(false);
    expect(CreateSurveySchema.safeParse({ title: topic, aiReviewModel: model }).success).toBe(false);
    expect(reviewModel({ type: 'mutual', aiReviewEnabled: true, aiReviewModel: 'glm-4.5-flash' }, 'server')).toBe('server');
  });

  it.each(SURVEY_MODELS)('uses %s for all four author actions', async model => {
    jsonChat.mockClear().mockResolvedValueOnce({ title: topic, questions: [question] })
      .mockResolvedValueOnce(question).mockResolvedValueOnce({ checks: [check] }).mockResolvedValueOnce(preReview);
    expect(await service.generateAiDraft(AiDraftSchema.parse({ topic, model }))).toMatchObject({ model });
    expect(await service.regenerateQuestion(RegenerateQuestionSchema.parse({ topic, currentTitle: '舊題', model })))
      .toMatchObject({ model, question });
    const result = await service.suggestAttentionChecks(id, owner, model);
    expect(result).toMatchObject({ model, checks: [{ insertAfterIndex: 2 }] });
    const item = result.checks[0].question;
    expect(item.title).toContain('咖啡品鑑會');
    expect(item.title).toContain(item.correctValue);
    expect(item.options.filter(o => o.label === item.correctValue)).toHaveLength(1);
    expect(await service.preReview(id, owner, model)).toMatchObject({ model, score: 85 });
    expect(jsonChat.mock.calls.map(args => args[2].model)).toEqual(Array(4).fill(model));
  });

  it('keeps mixed branches attached to their own questions and options after AI insertion, moves and copies', async () => {
    const src = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1';
    const dest = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2';
    const target = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3';
    const draft = await service.create(owner, CreateSurveySchema.parse({
      title: topic,
      questions: [
        { id: src, type: 'single_choice', title: '是否喝咖啡', sortOrder: 0,
          options: [{ id: 'a', label: '有', sortOrder: 0 }, { id: 'b', label: '沒有', sortOrder: 1 }],
          config: { skipLogic: [{ selectedOptionId: 'b', skipToQuestionIndex: 2 }] } },
        { ...question, id: dest, title: '偏好口味', sortOrder: 1, isRequired: false },
        { ...question, id: target, title: '用餐心得', sortOrder: 2 },
        { ...question, title: '點餐方式', sortOrder: 3 },
        { ...question, title: '服務', sortOrder: 4 },
      ],
      logicRules: [
        { triggerQuestionId: src, condition: 'eq', value: 'a', action: 'show', targetQuestionId: dest },
        { triggerQuestionId: dest, condition: 'is_empty', action: 'hide', targetQuestionId: target, sortOrder: 1 },
      ],
    }));
    expect(draft.questions[0].id).not.toBe(src);
    jsonChat.mockClear().mockResolvedValueOnce({ checks: [check] });
    const { question: item } = (await service.suggestAttentionChecks(draft.id, owner)).checks[0];
    const [first, second, third, fourth, fifth] = draft.questions;
    const questions = [
      { ...first, config: { skipLogic: [{ selectedOptionId: first.options[1].id, skipToQuestionIndex: 4 }] } },
      second, { ...item, config: { isAttentionCheck: true, correctValue: item.correctValue, kind: item.kind } },
      fifth, third, fourth,
    ].map((q, sortOrder) => ({ ...q, sortOrder }));
    const saved = await service.update(draft.id, owner, UpdateSurveySchema.parse({ questions }));
    const copy = await service.duplicate(saved.id, owner);
    expect(copy.questions[0].id).not.toBe(saved.questions[0].id);
    for (const form of [saved, copy]) {
      const [a, b, added, , c] = form.questions;
      expect(form.logicRules).toMatchObject([
        { triggerQuestionId: a.id, value: a.options[0].id, targetQuestionId: b.id },
        { triggerQuestionId: b.id, value: null, targetQuestionId: c.id },
      ]);
      expect(a.config).toMatchObject({ skipLogic: [{selectedOptionId: a.options[1].id, skipToQuestionIndex: 4}] });
      expect(added.config).toMatchObject({ isAttentionCheck: true, correctValue: item.correctValue });
      const branch = (i: number) => service.evaluateLogicRules(form.id, { [a.id]: { selectedOptionIds: [a.options[i].id] } });
      const skipped = await branch(1);
      expect(skipped.visibleQuestionIds.has(c.id)).toBe(true);
      expect(skipped.visibleQuestionIds.has(added.id)).toBe(false);
      const empty = await branch(0);
      expect(empty.visibleQuestionIds.has(c.id)).toBe(false);
      expect(empty.visibleQuestionIds.has(added.id)).toBe(true);
    }
    const invalid = { ...saved.logicRules[0], targetQuestionId: copy.questions[2].id };
    await expect(service.update(saved.id, owner, UpdateSurveySchema.parse({
      title: '不應存入', questions: saved.questions, logicRules: [invalid],
    }))).rejects.toThrow(/跳題/);
    const retained = await service.findOneDetailed(saved.id, owner);
    expect(retained.title).toBe(topic);
    expect(retained.logicRules).toEqual(saved.logicRules);
    expect((await service.update(saved.id, owner, { logicRules: [] })).logicRules).toEqual([]);
  });

  it('accepts 50 questions and refuses a 51st without replacing the saved draft', async () => {
    const questions = Array.from({ length: 50 }, (_, sortOrder) => ({ ...question, sortOrder }));
    const dto = CreateSurveySchema.parse({ title: topic, questions });
    const valid = UpdateSurveySchema.parse({ questions }).questions!;
    expect(valid).toHaveLength(50);
    const draft = await service.create(owner, dto);
    const tooMany = [...questions, { ...question, sortOrder: 50 }];
    for (const schema of [CreateSurveySchema, UpdateSurveySchema]) {
      expect(() => schema.parse({ title: topic, questions: tooMany })).toThrow(/50 題/);
    }
    await expect(service.update(draft.id, owner, {
      questions: [...valid, { ...valid[0], sortOrder: 50 }],
    })).rejects.toThrow(/50 題/);
    const saved = await service.findOneDetailed(draft.id, owner);
    expect(saved.questions.map(q => q.id)).toEqual(draft.questions.map(q => q.id));
  });

  it.each([48, 49, 50])('respects the remaining space for checks with %i questions', async length => {
    const draft = await service.create(owner, CreateSurveySchema.parse({
      title: topic,
      questions: Array.from({ length }, (_, sortOrder) => ({ ...question, sortOrder })),
    }));
    jsonChat.mockClear();
    if (length < 50) jsonChat.mockResolvedValueOnce({ checks: [check, { ...check, insertAfterIndex: 4 }] });
    const result = await service.suggestAttentionChecks(draft.id, owner);
    expect(result.checks).toHaveLength(50 - length);
    expect(jsonChat).toHaveBeenCalledTimes(length === 50 ? 0 : 1);
    if (length === 50) expect(result).toMatchObject({ note: expect.stringContaining('50') });
    else expect(jsonChat.mock.calls[0][1]).toContain(`設計 ${50 - length} 個情境`);
  });

  it('masks contact data in design and review prompts before truncation without editing the survey', async () => {
    const title = '餐飲問卷 contact@example.test';
    const longTitle = '甲'.repeat(74) + ' boundary@example.test';
    const draft = await service.create(owner, CreateSurveySchema.parse({
      title, description: '客服 0912-345-678',
      questions: [
        { type: 'single_choice', title: longTitle, sortOrder: 0, options: [
          { label: '店家 store@example.test', sortOrder: 0 }, { label: '其他', sortOrder: 1 },
        ] },
        ...Array.from({ length: 4 }, (_, i) => ({ ...question, sortOrder: i + 1 })),
      ],
    }));
    jsonChat.mockClear().mockResolvedValueOnce({ title: topic, questions: [question] })
      .mockResolvedValueOnce(question).mockResolvedValueOnce({ checks: [check] })
      .mockResolvedValueOnce(preReview).mockResolvedValueOnce({ overallScore: 80 })
      .mockResolvedValueOnce({ score: 90, passed: true, issues: [], suggestion: '' });
    await service.generateAiDraft(AiDraftSchema.parse({ topic: title, avoidTitles: [longTitle] }));
    await service.regenerateQuestion(RegenerateQuestionSchema.parse({ topic, currentTitle: longTitle }));
    await service.suggestAttentionChecks(draft.id, owner);
    await service.preReview(draft.id, owner);
    await service.aiImprove(draft.id, owner);
    await audit.evaluateSurvey(draft.id);
    expect(jsonChat).toHaveBeenCalledTimes(6);
    for (const [, prompt] of jsonChat.mock.calls) {
      expect(prompt).not.toMatch(/@example|0912|bound/);
      expect(prompt).toContain('[已遮蔽]');
    }
    const original = await service.findOneDetailed(draft.id, owner);
    expect(original.title).toBe(title);
    expect(original.questions[0].title).toBe(longTitle);
  });

  it('protects the original draft and review against invalid responses', async () => {
    jsonChat.mockReset().mockResolvedValueOnce({ questions: [] }).mockResolvedValueOnce({})
      .mockResolvedValueOnce({}).mockResolvedValueOnce({})
      .mockResolvedValueOnce({ checks: [{ insertAfterIndex: 2, question: { title: '你最常做什麼？', correctValue: '閱讀' } }] })
      .mockResolvedValueOnce({ checks: [] })
      .mockResolvedValueOnce({});
    await expect(service.generateAiDraft(AiDraftSchema.parse({ topic }))).rejects.toThrow();
    await expect(service.regenerateQuestion(RegenerateQuestionSchema.parse({ topic, currentTitle: '原題' }))).rejects.toThrow();
    await expect(service.suggestAttentionChecks(id, owner)).resolves.toMatchObject({ model: 'local-checks' });
    await expect(service.preReview(id, owner)).rejects.toThrow();
    await expect(service.preReview(id, 'another-owner')).rejects.toThrow('無權');
  });

  it.each([
    { reason: 'incomplete JSON fields', reply: { checks: [{ insertAfterIndex: 1 }] } },
    { reason: 'out-of-range location', reply: { checks: [{ ...check, insertAfterIndex: 6 }] } },
    { reason: 'empty list', reply: { checks: [] } },
  ])('uses the free backup for $reason before reporting success', async ({ reply }) => {
    jsonChat.mockReset().mockResolvedValueOnce(reply).mockResolvedValueOnce({ checks: [check] });
    const result = await service.suggestAttentionChecks(id, owner);
    expect(result).toMatchObject({
      requestedModel: 'glm-4.7-flash', model: 'glm-4.5-flash', checks: [{ insertAfterIndex: 2 }],
    });
    expect(jsonChat.mock.calls.map(c => c[2].model)).toEqual(SURVEY_MODELS);
    expect(jsonChat.mock.calls[0][1]).toBe(jsonChat.mock.calls[1][1]);
    for (const [, , options] of jsonChat.mock.calls) {
      expect(options).toMatchObject({ promptKey: 'attention-check', cache: false });
    }
  });

  it('uses local suggestions after malformed outputs without changing the draft or looping', async () => {
    jsonChat.mockReset().mockRejectedValueOnce(new ZaiError('parse', 'invalid JSON', 1))
      .mockResolvedValueOnce({ checks: [] });
    const result = await service.suggestAttentionChecks(id, owner);
    expect(result).toMatchObject({ model: 'local-checks', requestedModel: 'glm-4.7-flash' });
    const q = result.checks[0].question;
    expect(q.title).toContain(q.correctValue);
    expect(q.options.filter(o => o.label === q.correctValue)).toHaveLength(1);
    expect(jsonChat.mock.calls.map(c => c[2].model)).toEqual(SURVEY_MODELS);
    expect((await service.findOneDetailed(id, owner)).questions).toHaveLength(5);
  });

  it('distinguishes the same event across saved and newly proposed checks on fallback', async () => {
    const draft = await service.create(owner, CreateSurveySchema.parse({
      title: topic,
      questions: [
        { ...question, title: '活動通知：「咖啡品鑑會」將在一樓舉行。依照通知，活動在哪一層樓？', sortOrder: 0 },
        ...Array.from({ length: 19 }, (_, i) => ({ ...question, sortOrder: i + 1 })),
      ],
    }));
    jsonChat.mockReset()
      .mockRejectedValueOnce(new ZaiError('http_5xx', '503', 1, 503))
      .mockResolvedValueOnce({ checks: [check, { ...check, event: '咖啡 品鑑會', insertAfterIndex: 7 }] });
    const result = await service.suggestAttentionChecks(draft.id, owner);
    expect(result).toMatchObject({ requestedModel: 'glm-4.7-flash', model: 'glm-4.5-flash' });
    expect(result.checks.map(c => c.question.title)).toEqual([
      expect.stringContaining('第 2 場'), expect.stringContaining('第 3 場'),
    ]);
    for (const { question: item } of result.checks) expect(item.title).toContain(item.correctValue);
  });

  it('ignores any supplied answer, checks the insertion range and handles overload', async () => {
    jsonChat.mockResolvedValueOnce({ checks: [{ ...check, detail: 'time', correctValue: '錯誤' }] })
      .mockResolvedValueOnce({ checks: [{ ...check, insertAfterIndex: 99 }] })
      .mockRejectedValueOnce(new ZaiError('http_4xx', 'HTTP 429', 1, 429, '1305'));
    const result = await service.suggestAttentionChecks(id, owner);
    const item = result.checks[0].question;
    expect(item.correctValue).not.toBe('錯誤');
    expect(item.title).toContain(item.correctValue);
    await expect(service.suggestAttentionChecks(id, owner, 'glm-4.5-flash')).resolves.toMatchObject({ model: 'local-checks' });
    await expect(service.preReview(id, owner, 'glm-4.5-flash')).rejects.toThrow('模型忙碌');
    jsonChat.mockReset();
  });

  it('does not send explicit local checks to AI and enforces access and remaining slots', async () => {
    jsonChat.mockReset();
    await expect(service.suggestAttentionChecks(id, 'someone', 'glm-4.7-flash', 'local')).rejects.toThrow('無權');
    for (const size of [4, 5, 20, 49, 50]) {
      const s = await service.create(owner, CreateSurveySchema.parse({ title: topic,
        questions: Array.from({ length: size }, (_, sortOrder) => ({ ...question, sortOrder })),
      }));
      const r = await service.suggestAttentionChecks(s.id, owner, 'glm-4.7-flash', 'local');
      expect(r.checks).toHaveLength(size === 4 || size === 50 ? 0 : size === 20 ? 2 : 1);
      expect(new Set(r.checks.map(x => x.insertAfterIndex)).size).toBe(r.checks.length);
      expect(r).not.toHaveProperty('requestedModel');
    }
    expect(jsonChat).not.toHaveBeenCalled();
  });

  it('switches free models for each design operation without resending contact info', async () => {
    const call = vi.fn();
    const fresh = () => new SurveysService(db, { jsonChat: call } as never, audit, {} as never, {} as never);
    const instance = fresh();
    for (const response of [{ title: topic, questions: [question] }, question, { checks: [check] }, preReview]) {
      call.mockRejectedValueOnce(new ZaiError('http_5xx', '503', 1, 503)).mockResolvedValueOnce(response);
    }
    const fromBackup = { model: 'glm-4.5-flash', requestedModel: 'glm-4.7-flash' };
    expect(await instance.generateAiDraft(AiDraftSchema.parse({ topic: topic + ' user@example.test' }))).toMatchObject(fromBackup);
    expect(await instance.regenerateQuestion(RegenerateQuestionSchema.parse({ topic, currentTitle: '舊題' }))).toMatchObject(fromBackup);
    expect(await instance.suggestAttentionChecks(id, owner)).toMatchObject(fromBackup);
    // After three errors the next operation skips the unavailable primary.
    // Keep the independent pre-review failover check on a fresh client too.
    expect(await fresh().preReview(id, owner)).toMatchObject(fromBackup);
    expect(call.mock.calls.map(c => c[2].model)).toEqual(Array(4).fill(SURVEY_MODELS).flat());
    expect(call.mock.calls[0][1]).toBe(call.mock.calls[1][1]);
    expect(call.mock.calls[1][1]).not.toMatch(/@example/);
    call.mockClear().mockResolvedValueOnce(preReview);
    expect(await instance.preReview(id, owner)).toMatchObject(fromBackup);
    expect(call.mock.calls.map(c => c[2].model)).toEqual(['glm-4.5-flash']);
  });

  it('persists changes, locks them after publication and keeps admin review separate', async () => {
    await service.update(id, owner, { aiReviewModel: 'glm-4.7-flash' });
    expect((await service.findOneDetailed(id, owner)).aiReviewModel).toBe('glm-4.7-flash');
    expect((await service.duplicate(id, owner)).aiReviewModel).toBe('glm-4.7-flash');
    await db.update(schema.surveys).set({ status: 'published' }).where(eq(schema.surveys.id, id));
    await expect(service.update(id, owner, { aiReviewModel: 'glm-4.5-flash' })).rejects.toThrow('不可修改');
    jsonChat.mockClear().mockResolvedValue({ score: 90, passed: true, issues: [], suggestion: '' });
    await audit.auditSurveyAsync(id);
    await audit.evaluateSurvey(id);
    expect(jsonChat.mock.calls.map(args => args[2].model)).toEqual(['glm-4.7-flash', 'platform']);
    jsonChat.mockClear().mockRejectedValueOnce(new ZaiError('timeout', 'timeout', 1));
    await audit.auditSurveyAsync(id);
    expect(jsonChat.mock.calls.map(args => args[2].model)).toEqual(SURVEY_MODELS);
    const saved = await service.findOneDetailed(id, owner);
    expect(saved.aiReviewModel).toBe('glm-4.7-flash');
    expect(saved.aiRejectReason).toContain('GLM-4.5-Flash');
    expect(saved.status).toBe('published');
  });
});

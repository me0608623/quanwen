/**
 * Phase B — Mutual 互惠流程整合測試
 *
 * 覆蓋:
 *  1. matchWaitingPairs: 兩個 waiting → 配對成 matched + 通知雙方
 *  2. matchWaitingPairs: 同一人兩份問卷 → 不會配對到自己
 *  3. submitMutualResponse: A 先填 → status=a_done, 通知 B
 *  4. submitMutualResponse: 雙方都填 → status=both_done, 雙方通知
 *  5. submitMutualResponse: status=waiting 時提交 → BadRequest
 *  6. submitMutualResponse: 重複提交 → BadRequest
 *  7. submitMutualResponse: AI 退件 → pair cancelled + 對方那份重新進池
 *  8. getPairWithSurvey: matched 時回 survey (對方那份)
 *  9. getPairWithSurvey: both_done 時回 unlocked block (對方填我的答案)
 *  10. expireOverduePairs: expiresAt 過了 → status=expired
 */
import { describe, it, expect, beforeAll, beforeEach, vi } from 'vitest';
import { drizzle } from 'drizzle-orm/pglite';
import { PGlite } from '@electric-sql/pglite';
import { eq } from 'drizzle-orm';
import { BadRequestException } from '@nestjs/common';
import { PROOF_DDL } from './proof-image';
import sharp = require('sharp');
import { FULL_SCHEMA_DDL } from '../test-helpers/pglite-ddl';
import * as schema from '../db/schema';
import { CryptoService, ENCRYPTED_ANSWER_PLACEHOLDER } from '../common/crypto.service';
import { MutualService } from './mutual.service';
import { ReputationService } from '../responses/reputation.service';
import type { AppDb } from '../db';
import type { NotificationsService } from '../notifications/notifications.service';
import type { SpinService } from '../spin/spin.service';
import type { QualityAuditService } from '../responses/quality-audit.service';

const U1 = '11111111-1111-1111-1111-111111111111';
const U2 = '22222222-2222-2222-2222-222222222222';
const U3 = '33333333-3333-3333-3333-333333333333';

describe('MutualService (integration)', () => {
  let client: PGlite;
  let db: ReturnType<typeof drizzle<typeof schema>>;
  let service: MutualService;
  let notificationsService: NotificationsService;
  let qualityAuditService: QualityAuditService;
  let notifications: { calls: Array<Record<string, unknown>>; reset: () => void };
  let qualityAudit: { setScore: (n: number) => void; setStatus: (s: 'passed' | 'rejected' | 'suspicious') => void };
  let repCalls: Array<{ userId: string; delta: number; reason: string }>;

  beforeAll(async () => {
    client = new PGlite();
    await client.exec(FULL_SCHEMA_DDL);
    await client.exec(PROOF_DDL);

    await client.exec(`
      INSERT INTO users (id, email, role, display_name) VALUES
        ('${U1}', 'u1@test.local', 'respondent', 'User 1'),
        ('${U2}', 'u2@test.local', 'respondent', 'User 2'),
        ('${U3}', 'u3@test.local', 'respondent', 'User 3');
    `);

    db = drizzle(client, { schema }) as unknown as ReturnType<typeof drizzle<typeof schema>>;

    notifications = {
      calls: [],
      reset: () => { notifications.calls = []; },
    };
    notificationsService = {
      create: async (dto: Record<string, unknown>) => {
        notifications.calls.push(dto);
      },
    } as unknown as NotificationsService;

    let currentScore = 90;
    let currentStatus: 'passed' | 'rejected' | 'suspicious' = 'passed';
    qualityAudit = {
      setScore: (n) => { currentScore = n; },
      setStatus: (s) => { currentStatus = s; },
    };
    qualityAuditService = {
      audit: async (_responseId: string) => ({
        behaviorScore: currentScore,
        signalScores: { timing: 1, attentionCheck: null, reverseConsistency: null, textQuality: 1, choicePattern: 1 },
        llmScore: null,
        llmReasoning: null,
        llmEvidence: [],
        finalScore: currentScore,
        status: currentStatus,
        flags: [],
      }),
    } as unknown as QualityAuditService;

    // ReputationService: 我們不關心歷史記錄, 給 stub
    repCalls = [];
    const reputationService = {
      adjust: async (userId: string, delta: number, reason: string) => {
        repCalls.push({ userId, delta, reason });
        return null;
      },
    } as unknown as ReputationService;

    // PGlite drizzle 與 node-postgres drizzle 的 type 略有差異，但執行期相容
    service = new MutualService(db as unknown as AppDb, notificationsService, qualityAuditService, reputationService, undefined, undefined, new CryptoService());
  });

  let queuedAt = 0;
  beforeEach(async () => {
    // The first row survives a match. Give ordered fixtures distinct instants
    // even when PGlite completes both INSERTs within the same millisecond.
    queuedAt = Date.now() - 1000;
    // 清掉所有 mutual_pairs / responses / profiles 並重設 mock 狀態
    await client.exec(`DELETE FROM response_answers; DELETE FROM survey_responses; DELETE FROM mutual_pairs; DELETE FROM question_options; DELETE FROM survey_questions; DELETE FROM surveys; DELETE FROM reputation_history; DELETE FROM respondent_profiles;`);
    notifications.reset();
    qualityAudit.setScore(90);
    qualityAudit.setStatus('passed');
    repCalls = [];
  });

  // ─── 輔助函式 ────────────────────────────────────────────────────────────

  async function createMutualSurvey(userId: string, title: string): Promise<string> {
    const result = await client.query<{ id: string }>(
      `INSERT INTO surveys (surveyor_id, title, status, type, target_count) VALUES ($1, $2, 'published', 'mutual', 9999) RETURNING id::text`,
      [userId, title],
    );
    const surveyId = result.rows[0].id;
    // 加一題 text 題
    await client.query(
      `INSERT INTO survey_questions (survey_id, type, title, sort_order, is_required) VALUES ($1, 'text', '請說明？', 0, true)`,
      [surveyId],
    );
    return surveyId;
  }

  async function enqueue(userId: string, surveyId: string): Promise<string> {
    const result = await client.query<{ id: string }>(
      `INSERT INTO mutual_pairs (a_user_id, a_survey_id, status, created_at) VALUES ($1, $2, 'waiting', $3) RETURNING id::text`,
      [userId, surveyId, new Date(++queuedAt).toISOString()],
    );
    return result.rows[0].id;
  }

  async function createExternalSurvey(userId: string, title: string): Promise<string> {
    const result = await client.query<{ id: string }>(
      `INSERT INTO surveys (surveyor_id, title, status, type, external_url, target_count) VALUES ($1, $2, 'published', 'mutual', 'https://forms.gle/x', 9999) RETURNING id::text`,
      [userId, title],
    );
    return result.rows[0].id;
  }

  async function getQuestionId(surveyId: string): Promise<string> {
    const r = await client.query<{ id: string }>(
      `SELECT id::text FROM survey_questions WHERE survey_id = $1 LIMIT 1`,
      [surveyId],
    );
    return r.rows[0].id;
  }

  // ─── 測試 ───────────────────────────────────────────────────────────────

  it('互惠回傳最少條件欄位，交卷只驗證依分流可見的必填檢核題', async () => {
    const pairId = await enqueue(U1, await createMutualSurvey(U1, '甲卷'));
    const surveyId = await createMutualSurvey(U2, '乙卷');
    const first = await getQuestionId(surveyId);
    await enqueue(U2, surveyId);
    await service.matchWaitingPairs();
    const [check] = await db.insert(schema.surveyQuestions).values({
      surveyId, type: 'text', title: '請按指定作答', sortOrder: 1, isRequired: true,
      config: {isAttentionCheck:true,correctValue:'internal-check-key'},
    }).returning();
    await db.insert(schema.surveyLogicRules).values({
      surveyId, triggerQuestionId: first, targetQuestionId: check.id, action: 'show', condition: 'eq', value:'出現',
    });
    const {survey}=await service.getPairWithSurvey(pairId,U1);
    expect(survey?.logicRules[0]).toMatchObject({triggerQuestionId:first,targetQuestionId:check.id,value:'出現'});
    expect(JSON.stringify(survey)).not.toMatch(/internal-check-key|isAttentionCheck/);
    await expect(service.submitMutualResponse(pairId,U1,[{questionId:first,textAnswer:'出現'}])).rejects.toThrow('尚有必填');
    await expect(service.submitMutualResponse(pairId,U1,[{questionId:first,textAnswer:'略過'},{questionId:check.id,textAnswer:'過期'}])).rejects.toThrow('應被隱藏');
    await expect(service.submitMutualResponse(pairId,U1,[{questionId:first,textAnswer:'略過'}])).resolves.toBeDefined();
  });

  it('同類別的站內與外部問卷不能混配，改找可用同一方式解鎖的對手', async () => {
    const external = await createExternalSurvey(U1, '外部一');
    const internal = await createMutualSurvey(U2, '站內');
    const partner = await createExternalSurvey(U3, '外部二');
    await client.query("UPDATE surveys SET category = 'academic' WHERE id IN ($1, $2)", [external, internal]);
    const pairId = await enqueue(U1, external);
    await enqueue(U2, internal);
    await enqueue(U3, partner);
    await service.matchWaitingPairs();

    const { pair } = await service.getPairWithSurvey(pairId, U1);
    expect(pair.bSurveyId).toBe(partner);
    expect((await service.listMyPairs(U2))[0].status).toBe('waiting');
    await service.submitProof(pairId, U1, 'https://example.test/a.png');
    expect((await service.submitProof(pairId, U3, 'https://example.test/b.png')).status).toBe('both_done');
  });

  it('即時 FIFO 找不到相同填答方式時保留雙方等待，不發配對通知', async () => {
    await enqueue(U1, await createMutualSurvey(U1, '站內'));
    await enqueue(U2, await createExternalSurvey(U2, '外部'));
    await service.tryOnDemandMatch();
    const pairs = await db.select().from(schema.mutualPairs);
    expect(pairs.map(p => p.status)).toEqual(['waiting', 'waiting']);
    expect(notifications.calls).toHaveLength(0);
  });

  it('指定配對編號時不消耗填答方式不同的等待名額', async () => {
    await enqueue(U1, await createExternalSurvey(U1, '外部'));
    const code = await enqueue(U2, await createMutualSurvey(U2, '站內'));
    await expect(service.matchByCode(U1, code)).rejects.toThrow(/站內/);
    expect(await service.getPoolStats(U1)).toEqual({ waiting: 2, myWaiting: 1 });
    expect(notifications.calls).toHaveLength(0);
  });

  it('指定問卷 ID 時選自己最早的相容問卷，略過較早的站內問卷', async () => {
    const first = await enqueue(U1, await createMutualSurvey(U1, '站內'));
    const compatible = await enqueue(U1, await createExternalSurvey(U1, '外部一'));
    await enqueue(U1, await createExternalSurvey(U1, '外部二'));
    const target = await createExternalSurvey(U2, '外部三');
    await enqueue(U2, target);
    expect(await service.matchByCode(U1, target)).toEqual({ pairId: compatible });
    expect((await service.getPairWithSurvey(first, U1)).pair.status).toBe('waiting');
  });

  it('配對池以時間及編號穩定分頁，舊版只取 20 份', async () => {
    const ids: string[] = [];
    for (let i = 0; i < 22; i++) ids.push(await enqueue(U2, await createMutualSurvey(U2, '問卷' + i)));
    await db.update(schema.mutualPairs).set({ createdAt: new Date() });
    const first = await service.poolPage(U1);
    expect(first.items).toHaveLength(20);
    expect(await service.listAvailablePool(U1)).toEqual(first.items);
    const second = await service.poolPage(U1, first.nextCursor);
    expect(second.nextCursor).toBeNull();
    expect([...first.items, ...second.items].map(item => item.id)).toEqual(ids.sort().reverse());
    await expect(service.poolPage(U1, 'invalid')).rejects.toThrow(/分頁/);
  });

  it('手動選單依自己等待中的填答方式篩選，尚無問卷或兩種方式皆有時可瀏覽全部', async () => {
    const external = await enqueue(U2, await createExternalSurvey(U2, '外部'));
    const internal = await enqueue(U3, await createMutualSurvey(U3, '站內'));
    const available = async () => (await service.listAvailablePool(U1)).map(item => item.id).sort();
    expect(await available()).toEqual([external, internal].sort());
    await enqueue(U1, await createMutualSurvey(U1, '我的站內'));
    expect(await available()).toEqual([internal]);
    expect((await service.listAvailablePool(U2))).toHaveLength(0);
    await enqueue(U1, await createExternalSurvey(U1, '我的外部'));
    expect(await available()).toEqual([external, internal].sort());
  });

  it('自動與指定配對都略過已暫停的同類型問卷', async () => {
    const paused = await createExternalSurvey(U2, '暫停');
    await enqueue(U1, await createExternalSurvey(U1, '外部'));
    const code = await enqueue(U2, paused);
    await db.update(schema.surveys).set({ status: 'paused' }).where(eq(schema.surveys.id, paused));
    expect(await service.listAvailablePool(U1)).toEqual([]);
    await expect(service.matchByCode(U1, code)).rejects.toThrow(/找不到/);
    await service.matchWaitingPairs();
    expect((await service.listMyPairs(U1))[0].status).toBe('waiting');
    expect(notifications.calls).toHaveLength(0);
  });

  it('1. matchWaitingPairs: 兩個不同 user 的 waiting → matched + 通知雙方', async () => {
    const s1 = await createMutualSurvey(U1, 'U1 survey');
    const s2 = await createMutualSurvey(U2, 'U2 survey');
    const p1 = await enqueue(U1, s1);
    await enqueue(U2, s2);

    await service.matchWaitingPairs();

    const pairs = await db.select().from(schema.mutualPairs);
    expect(pairs.length).toBe(1);
    expect(pairs[0].status).toBe('matched');
    expect(pairs[0].aUserId).toBe(U1);
    expect(pairs[0].bUserId).toBe(U2);
    expect(pairs[0].id).toBe(p1);
    expect(pairs[0].matchedAt).toBeTruthy();
    expect(pairs[0].expiresAt).toBeTruthy();

    const matchedNotifs = notifications.calls.filter((c) => c.title === '互惠配對成功');
    expect(matchedNotifs.length).toBe(2);
  });

  it('同一時刻進入配對池，以相同 ID 順序決定保留的配對，雙方均能開啟', async () => {
    const first = await enqueue(U1, await createMutualSurvey(U1, '第一份'));
    const second = await enqueue(U2, await createMutualSurvey(U2, '第二份'));
    await client.exec('UPDATE mutual_pairs SET created_at=now()');
    await service.matchWaitingPairs();
    const [survivor] = [first, second].sort();
    const pairs = await db.select().from(schema.mutualPairs);
    expect(pairs).toHaveLength(1);
    expect(pairs[0]).toMatchObject({id:survivor, status:'matched'});
    for (const user of [U1,U2]) {
      expect((await service.getPairWithSurvey(survivor,user)).survey?.questions).toHaveLength(1);
    }
  });

  it('2. matchWaitingPairs: 同一人兩份問卷 → 不配對到自己', async () => {
    const s1 = await createMutualSurvey(U1, 'U1 first');
    const s2 = await createMutualSurvey(U1, 'U1 second');
    await enqueue(U1, s1);
    await enqueue(U1, s2);

    await service.matchWaitingPairs();

    const pairs = await db.select().from(schema.mutualPairs);
    expect(pairs.length).toBe(2);
    expect(pairs.every((p) => p.status === 'waiting')).toBe(true);
  });

  it('3. submitMutualResponse: A 先填 → status=a_done, B 收到通知', async () => {
    const s1 = await createMutualSurvey(U1, 'U1 survey');
    const s2 = await createMutualSurvey(U2, 'U2 survey');
    await enqueue(U1, s1);
    await enqueue(U2, s2);
    await service.matchWaitingPairs();

    const [pair] = await db.select().from(schema.mutualPairs);
    const q2Id = await getQuestionId(s2);

    notifications.reset();
    const result = await service.submitMutualResponse(pair.id, U1, [
      { questionId: q2Id, textAnswer: '我認為這個產品很不錯,給我很多啟發。' },
    ]);

    expect(result.pairId).toBe(pair.id);
    expect(result.responseId).toBeTruthy();

    const [updated] = await db.select().from(schema.mutualPairs).where(eq(schema.mutualPairs.id, pair.id));
    expect(updated.status).toBe('a_done');
    expect(updated.aFilledAt).toBeTruthy();
    expect(updated.aResponseId).toBe(result.responseId);

    const notif = notifications.calls.find((c) => c.title === '對方已完成互惠填答');
    expect(notif).toBeTruthy();
    expect(notif!.userId).toBe(U2);
  });

  it('4. submitMutualResponse: 雙方都填 → status=both_done + 兩邊都通知解鎖', async () => {
    const s1 = await createMutualSurvey(U1, 'U1 survey');
    const s2 = await createMutualSurvey(U2, 'U2 survey');
    await enqueue(U1, s1);
    await enqueue(U2, s2);
    await service.matchWaitingPairs();

    const [pair] = await db.select().from(schema.mutualPairs);
    const q1Id = await getQuestionId(s1);
    const q2Id = await getQuestionId(s2);

    await service.submitMutualResponse(pair.id, U1, [{ questionId: q2Id, textAnswer: '答案 A 寫長一點不會被擋。' }]);
    notifications.reset();
    await service.submitMutualResponse(pair.id, U2, [{ questionId: q1Id, textAnswer: '答案 B 也寫長一點。' }]);

    const [final] = await db.select().from(schema.mutualPairs).where(eq(schema.mutualPairs.id, pair.id));
    expect(final.status).toBe('both_done');
    expect(final.aFilledAt).toBeTruthy();
    expect(final.bFilledAt).toBeTruthy();

    const unlockedNotifs = notifications.calls.filter((c) => c.title === '互惠問卷已解鎖');
    expect(unlockedNotifs.length).toBe(2);
  });

  it('站內雙方同時通過審核，兩份作答都連結成功並各收到一次解鎖通知', async () => {
    const { id, a, b } = await matchForSubmission(false);
    const questionA = await getQuestionId(a);
    const questionB = await getQuestionId(b);

    // 讓兩邊都完成審核再同時進入真正的配對更新，不靠延遲猜測順序。
    const audit = qualityAuditService.audit.bind(qualityAuditService);
    let release!: () => void;
    const ready = new Promise<void>(resolve => { release = resolve; });
    let count = 0;
    const barrier = vi.spyOn(qualityAuditService, 'audit').mockImplementation(async (...args) => {
      const verdict = await audit(...args);
      if (++count === 2) release();
      await ready;
      return verdict;
    });
    try {
      const [first, second] = await Promise.all([
        service.submitMutualResponse(id, U1, [{ questionId: questionB, textAnswer: '第一位的回答' }]),
        service.submitMutualResponse(id, U2, [{ questionId: questionA, textAnswer: '第二位的回答' }]),
      ]);
      const viewA = await service.getPairWithSurvey(id, U1);
      const viewB = await service.getPairWithSurvey(id, U2);
      expect(viewA.pair).toMatchObject({
        status: 'both_done', aResponseId: first.responseId, bResponseId: second.responseId,
        aFilledAt: expect.any(Date), bFilledAt: expect.any(Date),
      });
      expect(viewA.unlocked?.questions[0].answer?.textAnswer).toBe('第二位的回答');
      expect(viewB.unlocked?.questions[0].answer?.textAnswer).toBe('第一位的回答');
      const unlocked = notifications.calls.filter(c => c.title === '互惠問卷已解鎖');
      expect(unlocked.map(c => c.userId).sort()).toEqual([U1, U2]);
      expect(notifications.calls.filter(c => c.title === '對方已完成互惠填答')).toHaveLength(1);
    } finally {
      release();
      barrier.mockRestore();
    }
  });

  it.each([U1, U2])('站內同一人同時重送時只記一份答案，另一份回報重複提交 (%s)', async userId => {
    const { id, a, b } = await matchForSubmission(false);
    const questionId = await getQuestionId(userId === U1 ? b : a);
    const results = await Promise.allSettled(['第一次送出', '第二次送出'].map(textAnswer =>
      service.submitMutualResponse(id, userId, [{ questionId, textAnswer }])));
    expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1);
    const duplicate = results.find(result => result.status === 'rejected');
    expect(duplicate?.reason).toBeInstanceOf(BadRequestException);
    expect(duplicate?.reason.message).toMatch(/已提交/);
    expect(await db.select().from(schema.surveyResponses)).toHaveLength(1);
    expect(await db.select().from(schema.responseAnswers)).toHaveLength(1);
    expect(repCalls).toHaveLength(1);
    expect(notifications.calls).toHaveLength(1);
    const view = await service.getPairWithSurvey(id, userId);
    expect(view.pair.status).toBe(userId === U1 ? 'a_done' : 'b_done');
    expect(view.unlocked).toBeNull();
  });

  it('5. submitMutualResponse: status=waiting 提交 → BadRequest', async () => {
    const s1 = await createMutualSurvey(U1, 'U1 survey');
    const pairId = await enqueue(U1, s1);
    // 故意不 match
    const qId = await getQuestionId(s1);
    await expect(
      service.submitMutualResponse(pairId, U1, [{ questionId: qId, textAnswer: 'x' }]),
    ).rejects.toThrow(BadRequestException);
  });

  it('6. submitMutualResponse: 重複提交 → BadRequest', async () => {
    const s1 = await createMutualSurvey(U1, 'U1 survey');
    const s2 = await createMutualSurvey(U2, 'U2 survey');
    await enqueue(U1, s1);
    await enqueue(U2, s2);
    await service.matchWaitingPairs();
    const [pair] = await db.select().from(schema.mutualPairs);
    const q2Id = await getQuestionId(s2);
    await service.submitMutualResponse(pair.id, U1, [{ questionId: q2Id, textAnswer: '答案 1 寫長一點。' }]);
    await expect(
      service.submitMutualResponse(pair.id, U1, [{ questionId: q2Id, textAnswer: '答案 2 再次提交。' }]),
    ).rejects.toThrow(BadRequestException);
  });

  it('7. submitMutualResponse: AI 退件 → pair cancelled + 對方重新進池', async () => {
    const s1 = await createMutualSurvey(U1, 'U1 survey');
    const s2 = await createMutualSurvey(U2, 'U2 survey');
    await enqueue(U1, s1);
    await enqueue(U2, s2);
    await service.matchWaitingPairs();
    const [pair] = await db.select().from(schema.mutualPairs);
    const q2Id = await getQuestionId(s2);

    qualityAudit.setStatus('rejected');
    qualityAudit.setScore(20);

    await expect(
      service.submitMutualResponse(pair.id, U1, [{ questionId: q2Id, textAnswer: 'aaaaaa' }]),
    ).rejects.toThrow(BadRequestException);

    const allPairs = await db.select().from(schema.mutualPairs);
    const original = allPairs.find((p) => p.id === pair.id);
    expect(original?.status).toBe('cancelled');

    // 對方 (U2) 那份 survey 應被重新放回 waiting (新 row)
    const reinserted = allPairs.find((p) => p.aUserId === U2 && p.aSurveyId === s2 && p.status === 'waiting');
    expect(reinserted).toBeTruthy();

    // 通知雙方
    const cancelNotif = notifications.calls.find((c) => c.title === '互惠配對已取消（AI 退件）');
    expect(cancelNotif).toBeTruthy();
    expect(cancelNotif!.userId).toBe(U1);
  });

  it.each(['扣分', '退件通知', '對方通知'] as const)(
    '互惠退件後即使%s失敗，也不解鎖已通過的答案、不發轉盤機會，並保留對方重新配對的機會',
    async failure => {
      const { id, a, b } = await matchForSubmission(false);
      await service.submitMutualResponse(id, U1, [{ questionId: await getQuestionId(b), textAnswer: '應保持鎖定的回覆' }]);
      qualityAudit.setScore(20);
      qualityAudit.setStatus('rejected');
      const adjust = vi.fn().mockResolvedValue(57);
      if (failure === '扣分') adjust.mockRejectedValueOnce(new Error('模擬扣分失敗'));
      const failedRecipient = failure === '退件通知' ? U2 : failure === '對方通知' ? U1 : null;
      const notify = vi.fn(async (dto: { userId: string }) => {
        if (dto.userId === failedRecipient) throw new Error('模擬通知失敗');
      });
      const grantChance = vi.fn().mockResolvedValue(undefined);
      const isolated = new MutualService(
        db as unknown as AppDb, { create: notify } as unknown as NotificationsService, qualityAuditService,
        { adjust } as unknown as ReputationService, { grantChance } as unknown as SpinService,
      );
      await expect(isolated.submitMutualResponse(id, U2, [
        { questionId: await getQuestionId(a), textAnswer: '品質未達標' },
      ])).rejects.toThrow(/品質未達標/);
      const state = await service.getPairWithSurvey(id, U2);
      expect(state.pair).toMatchObject({ status: 'cancelled', bResponseId: null, bFilledAt: null });
      expect(state.unlocked).toBeNull();
      expect((await service.getPairWithSurvey(id, U1)).unlocked).toBeNull();
      const [row] = await db.select().from(schema.surveyResponses).where(eq(schema.surveyResponses.respondentId, U2));
      expect(row).toMatchObject({ status: 'rejected', qualityScore: 20 });
      expect(grantChance).not.toHaveBeenCalled();
      expect(adjust).toHaveBeenCalledWith(U2, -3, expect.any(String), expect.anything());
      expect(notify.mock.calls.map(([dto]) => dto.userId).sort()).toEqual([U1, U2]);
      expect(await service.getPoolStats(U1)).toEqual({ waiting: 1, myWaiting: 1 });
    },
  );

  it.each(['審核中斷', '模型暫時無法評分', '審核輸入錯誤'] as const)(
    '互惠%s時不解鎖、不發獎，保留對方作答並允許本人重試',
    async issue => {
      const { id, a, b } = await matchForSubmission(false);
      const first = await service.submitMutualResponse(id, U1, [
        { questionId: await getQuestionId(b), textAnswer: '已審核通過的回答' },
      ]);
      notifications.reset();
      const questionId = await getQuestionId(a);
      const adjust = vi.fn().mockResolvedValue(61);
      const grantChance = vi.fn().mockResolvedValue(undefined);
      const audit = vi.fn(qualityAuditService.audit.bind(qualityAuditService));
      if (issue === '模型暫時無法評分') {
        audit.mockResolvedValueOnce({
          ...await qualityAuditService.audit(first.responseId, { fillDurationSeconds: null }),
          status: 'suspicious', finalScore: 60, llmUnavailable: true,
        });
      } else {
        audit.mockRejectedValueOnce(issue === '審核輸入錯誤'
          ? new BadRequestException('請修正填答內容')
          : new Error('模擬內部審核故障'));
      }
      const isolated = new MutualService(
        db as unknown as AppDb, notificationsService, { audit } as unknown as QualityAuditService,
        { adjust } as unknown as ReputationService, { grantChance } as unknown as SpinService,
      );
      await expect(isolated.submitMutualResponse(id, U2, [
        { questionId, textAnswer: '第一次嘗試' },
      ])).rejects.toThrow(issue === '審核輸入錯誤' ? /請修正填答內容/ : /稍後.*試/);

      const view = await service.getPairWithSurvey(id, U2);
      expect(view.pair).toMatchObject({ status: 'a_done', aResponseId: null, bResponseId: null });
      expect((await service.getPairWithSurvey(id, U1)).pair.aResponseId).toBe(first.responseId);
      expect(view.unlocked).toBeNull();
      expect(await db.select().from(schema.surveyResponses)).toMatchObject([{ id: first.responseId, status: 'submitted' }]);
      expect(await db.select().from(schema.responseAnswers)).toMatchObject([{ textAnswer: '已審核通過的回答' }]);
      expect(notifications.calls).toHaveLength(0);
      expect(adjust).not.toHaveBeenCalled();
      expect(grantChance).not.toHaveBeenCalled();

      await isolated.submitMutualResponse(id, U2, [{ questionId, textAnswer: '重試後的回答' }]);
      expect((await service.getPairWithSurvey(id, U1)).unlocked?.questions[0].answer?.textAnswer).toBe('重試後的回答');
      expect(adjust).toHaveBeenCalledOnce();
      expect(grantChance).toHaveBeenCalledOnce();
    },
  );

  it('互惠審核完成前作答不列為已提交，正式退件後保留原紀錄', async () => {
    const { id, b } = await matchForSubmission(false);
    qualityAudit.setScore(20);
    qualityAudit.setStatus('rejected');
    const realAudit = qualityAuditService.audit.bind(qualityAuditService);
    let duringAudit: string | undefined;
    const spy = vi.spyOn(qualityAuditService, 'audit').mockImplementationOnce(async (responseId, behavior) => {
      const [pending] = await db.select().from(schema.surveyResponses).where(eq(schema.surveyResponses.id, responseId));
      duringAudit = pending.status;
      return realAudit(responseId, behavior);
    });
    try {
      await expect(service.submitMutualResponse(id, U1, [
        { questionId: await getQuestionId(b), textAnswer: '未達標的回覆' },
      ])).rejects.toThrow(/品質未達標/);
    } finally {
      spy.mockRestore();
    }
    expect(duringAudit).toBe('in_progress');
    expect(await db.select().from(schema.surveyResponses)).toMatchObject([{ status: 'rejected', qualityScore: 20 }]);
    expect(await db.select().from(schema.responseAnswers)).toHaveLength(1);
  });

  it.each(['passed', 'rejected'] as const)(
    '互惠審核期間配對已過期，延遲的 %s 結果不能改動配對、信譽或占用作答名額',
    async verdict => {
      const { id, b } = await matchForSubmission(false);
      const audit = qualityAuditService.audit.bind(qualityAuditService);
      qualityAudit.setStatus(verdict);
      qualityAudit.setScore(verdict === 'passed' ? 90 : 10);
      const pending = vi.spyOn(qualityAuditService, 'audit').mockImplementationOnce(async (...args) => {
        await db.update(schema.mutualPairs).set({ status: 'expired' }).where(eq(schema.mutualPairs.id, id));
        return audit(...args);
      });
      try {
        await expect(service.submitMutualResponse(id, U1, [
          { questionId: await getQuestionId(b), textAnswer: '配對已在審核時失效' },
        ])).rejects.toThrow(/配對已結束/);
      } finally {
        pending.mockRestore();
      }
      expect((await service.getPairWithSurvey(id, U1)).pair.status).toBe('expired');
      expect(await db.select().from(schema.surveyResponses)).toHaveLength(0);
      expect(await db.select().from(schema.responseAnswers)).toHaveLength(0);
      expect(repCalls).toHaveLength(0);
      expect(notifications.calls).toHaveLength(0);
    },
  );

  it.each(['通過', '退件', '作答更新'] as const)(
    '互惠%s寫入失敗時不留下孤立作答，保留原本進度並允許重試',
    async issue => {
      const { id, a, b } = await matchForSubmission(false);
      const first = await service.submitMutualResponse(id, U1, [
        { questionId: await getQuestionId(b), textAnswer: '原本的回答' },
      ]);
      const answers = [{ questionId: await getQuestionId(a), textAnswer: '第二人的回答' }];
      notifications.reset();
      repCalls = [];
      if (issue === '退件') {
        qualityAudit.setScore(10);
        qualityAudit.setStatus('rejected');
      }
      // 僅阻擋本次寫入，保留先前已提交的第一份作答。
      const responseFailure = issue === '作答更新';
      await client.exec(responseFailure
        ? 'ALTER TABLE survey_responses ADD CONSTRAINT test_result_failure CHECK (quality_score IS NULL) NOT VALID'
        : "ALTER TABLE mutual_pairs ADD CONSTRAINT test_result_failure CHECK (status = 'a_done') NOT VALID");
      try {
        await expect(service.submitMutualResponse(id, U2, answers)).rejects.toThrow();
      } finally {
        await client.exec(responseFailure
          ? 'ALTER TABLE survey_responses DROP CONSTRAINT test_result_failure'
          : 'ALTER TABLE mutual_pairs DROP CONSTRAINT test_result_failure');
      }
      const view = await service.getPairWithSurvey(id, U1);
      expect(view.pair).toMatchObject({ status: 'a_done', aResponseId: first.responseId, bResponseId: null });
      expect(view.unlocked).toBeNull();
      expect(await db.select().from(schema.surveyResponses)).toMatchObject([{ id: first.responseId }]);
      expect(await db.select().from(schema.responseAnswers)).toMatchObject([{ textAnswer: '原本的回答' }]);
      expect(repCalls).toHaveLength(0);
      expect(notifications.calls).toHaveLength(0);

      if (issue === '退件') {
        await expect(service.submitMutualResponse(id, U2, answers)).rejects.toThrow(/品質未達標/);
        expect((await service.getPairWithSurvey(id, U1)).pair.status).toBe('cancelled');
        expect(repCalls).toMatchObject([{ userId: U2, delta: -3 }]);
      } else {
        await service.submitMutualResponse(id, U2, answers);
        expect((await service.getPairWithSurvey(id, U1)).unlocked?.questions[0].answer?.textAnswer).toBe('第二人的回答');
        expect(repCalls).toMatchObject([{ userId: U2, delta: 1 }]);
      }
    },
  );

  it('互惠退件寫入配對失敗時不把已退件的回覆標成完成', async () => {
    const { id, b } = await matchForSubmission(false);
    qualityAudit.setScore(10);
    qualityAudit.setStatus('rejected');
    await client.exec("ALTER TABLE mutual_pairs ADD CONSTRAINT test_cancel_failure CHECK (status <> 'cancelled')");
    try {
      await expect(service.submitMutualResponse(id, U1, [
        { questionId: await getQuestionId(b), textAnswer: '測試審核寫入失敗' },
      ])).rejects.toThrow();
      expect((await service.getPairWithSurvey(id, U1)).pair).toMatchObject({
        status: 'matched', aFilledAt: null, aResponseId: null,
      });
      expect(notifications.calls).toHaveLength(0);
    } finally {
      await client.exec('ALTER TABLE mutual_pairs DROP CONSTRAINT test_cancel_failure');
    }
  });

  it('8. getPairWithSurvey: matched 時回對方那份 survey', async () => {
    const s1 = await createMutualSurvey(U1, 'U1 my survey');
    const s2 = await createMutualSurvey(U2, 'U2 their survey');
    await enqueue(U1, s1);
    await enqueue(U2, s2);
    await service.matchWaitingPairs();
    const [pair] = await db.select().from(schema.mutualPairs);

    await db.update(schema.surveyQuestions).set({
      config: { isAttentionCheck: true, correctValue: '示例', inputType: 'short', kind: 'instruction' },
    }).where(eq(schema.surveyQuestions.surveyId, s2));
    const detail = await service.getPairWithSurvey(pair.id, U1);
    expect(detail.survey?.id).toBe(s2);
    expect(detail.survey?.title).toBe('U2 their survey');
    expect(detail.survey?.questions[0].config).toEqual({ inputType: 'short' });
    expect(detail.unlocked).toBeNull();
  });

  it('9. getPairWithSurvey: both_done 時回 unlocked block', async () => {
    const s1 = await createMutualSurvey(U1, 'U1 my survey');
    const s2 = await createMutualSurvey(U2, 'U2 their survey');
    await enqueue(U1, s1);
    await enqueue(U2, s2);
    await service.matchWaitingPairs();
    const [pair] = await db.select().from(schema.mutualPairs);
    const q1Id = await getQuestionId(s1);
    const q2Id = await getQuestionId(s2);

    await service.submitMutualResponse(pair.id, U1, [{ questionId: q2Id, textAnswer: '我寫了一段比較長的內容讓 AI 判斷有意義。' }]);
    await service.submitMutualResponse(pair.id, U2, [{ questionId: q1Id, textAnswer: 'B 也寫了一段比較長的內容讓 AI 判斷有意義。' }]);

    // U1 視角應看到 U2 對 U1 的問卷的填答
    const detail = await service.getPairWithSurvey(pair.id, U1);
    expect(detail.unlocked).not.toBeNull();
    expect(detail.unlocked!.mySurveyTitle).toBe('U1 my survey');
    expect(detail.unlocked!.questions.length).toBe(1);
    expect(detail.unlocked!.questions[0].answer?.textAnswer).toContain('比較長');
  });

  it.each(['respondent', 'survey', 'in_progress', 'pending_review', 'rejected', 'rewarded'] as const)(
    '互惠解鎖只顯示配對對象在本人問卷的有效填答（%s）', async change => {
      const { id, a, b } = await matchForSubmission(false);
      const { responseId } = await service.submitMutualResponse(id, U1, [
        { questionId: await getQuestionId(b), textAnswer: '第一位的回答' },
      ]);
      await service.submitMutualResponse(id, U2, [
        { questionId: await getQuestionId(a), textAnswer: '第二位的回答' },
      ]);

      // 配對仍是 both_done，但關聯填答的歸屬或審核狀態已改變。
      const patch = change === 'respondent' ? { respondentId: U3 }
        : change === 'survey' ? { surveyId: await createMutualSurvey(U3, '第三份') }
        : { status: change };
      await db.update(schema.surveyResponses).set(patch).where(eq(schema.surveyResponses.id, responseId));
      const view = await service.getPairWithSurvey(id, U2);
      const answer = view.unlocked?.questions[0].answer;
      if (change === 'rewarded') expect(answer?.textAnswer).toBe('第一位的回答');
      else expect(answer).toBeNull();
      expect((await service.getPairWithSurvey(id, U1)).unlocked?.questions[0].answer?.textAnswer).toBe('第二位的回答');
    },
  );

  it('互惠解鎖只顯示問卷編號一致的答案，保留同份填答的其他題目', async () => {
    const { id, a, b } = await matchForSubmission(false);
    const first = await getQuestionId(a);
    const [second] = await db.insert(schema.surveyQuestions).values({
      surveyId: a, type: 'text', title: '其他建議', sortOrder: 1,
    }).returning();
    await service.submitMutualResponse(id, U1, [{ questionId: await getQuestionId(b), textAnswer: '正常回答' }]);
    await service.submitMutualResponse(id, U2, [
      { questionId: first, textAnswer: '錯置答案' },
      { questionId: second.id, textAnswer: '保留這一題' },
    ]);
    await db.update(schema.responseAnswers).set({ surveyId: b }).where(eq(schema.responseAnswers.questionId, first));
    const view = await service.getPairWithSurvey(id, U1);
    expect(view.unlocked?.questions.map(q => q.answer)).toMatchObject([null, { textAnswer: '保留這一題' }]);
  });

  it('互惠解鎖時遮蔽雙方答案中的姓名、電話與選項補充信箱，保留一般內容和選項', async () => {
    const { id, a, b } = await matchForSubmission(false);
    const name = await getQuestionId(a);
    await db.update(schema.surveyQuestions).set({ title: '請填寫姓名' }).where(eq(schema.surveyQuestions.id, name));
    const [choice] = await db.insert(schema.surveyQuestions).values({
      surveyId: a, type: 'single_choice', title: '聯絡管道', sortOrder: 1,
    }).returning();
    const [option] = await db.insert(schema.questionOptions).values({
      questionId: choice.id, label: '其他', sortOrder: 0,
    }).returning();
    const feedback = await getQuestionId(b);
    await service.submitMutualResponse(id, U1, [{ questionId: feedback, textAnswer: '方便使用 0912-345-678' }]);
    expect((await service.getPairWithSurvey(id, U2)).unlocked).toBeNull();
    await service.submitMutualResponse(id, U2, [
      { questionId: name, textAnswer: '王測試' },
      { questionId: choice.id, selectedOptionIds: [option.id], textAnswer: '客服 test@example.test' },
    ]);
    const viewA = await service.getPairWithSurvey(id, U1);
    const viewB = await service.getPairWithSurvey(id, U2);
    expect(viewA.unlocked?.questions.map(q => q.answer)).toMatchObject([
      { textAnswer: '[已遮蔽]' },
      { textAnswer: '客服 [已遮蔽]', selectedOptionIds: [option.id] },
    ]);
    expect(viewB.unlocked?.questions[0].answer?.textAnswer).toBe('方便使用 [已遮蔽]');
    expect(JSON.stringify([viewA, viewB])).not.toMatch(/王測試|0912-345-678|test@example\.test/);
    const [stored] = await db.select().from(schema.responseAnswers).where(eq(schema.responseAnswers.questionId, feedback));
    expect(stored.textAnswer).toBe('方便使用 0912-345-678');
  });

  it('互惠解鎖時遮蔽舊密文，未填的個資與加密題仍顯示未作答', async () => {
    const { id, a, b } = await matchForSubmission(false);
    const [contact, encrypted] = await db.insert(schema.surveyQuestions).values([
      { surveyId: a, type: 'text', title: '姓名', sortOrder: 1, isRequired: false },
      { surveyId: a, type: 'text', title: '備註', sortOrder: 2, isRequired: false, config: { encrypted: true } },
    ]).returning();
    await service.submitMutualResponse(id, U1, [{ questionId: await getQuestionId(b), textAnswer: '正常內容' }]);
    const original = await getQuestionId(a);
    const ciphertext = new CryptoService().encrypt('測試資料');
    await service.submitMutualResponse(id, U2, [
      { questionId: original, textAnswer: ciphertext },
      { questionId: contact.id, textAnswer: '  ' },
      { questionId: encrypted.id },
    ]);
    const detail = await service.getPairWithSurvey(id, U1);
    expect(detail.unlocked?.questions.map(q => q.answer)).toEqual([
      { textAnswer: ENCRYPTED_ANSWER_PLACEHOLDER, selectedOptionIds: null, ratingValue: null }, null, null,
    ]);
    expect(JSON.stringify(detail).includes(ciphertext)).toBe(false);
  });

  it('rejects a blank optional matrix without using the mutual submission', async () => {
    const s1 = await createMutualSurvey(U1, '問卷');
    const s2 = await createMutualSurvey(U2, '選填矩陣');
    const questionId = await getQuestionId(s2);
    await db.update(schema.surveyQuestions).set({
      type: 'matrix', isRequired: false,
      config: { matrix: { rows: ['環境', '服務'], columns: ['好', '快'], multiple: true } },
    }).where(eq(schema.surveyQuestions.id, questionId));
    await enqueue(U1, s1);
    await enqueue(U2, s2);
    await service.matchWaitingPairs();
    const [pair] = await db.select().from(schema.mutualPairs);
    const submit = (selected: boolean) => service.submitMutualResponse(pair.id, U1, [
      { questionId, textAnswer: JSON.stringify({ 服務: { 快: selected } }) },
    ]);
    await expect(submit(false)).rejects.toThrow('至少回答一題');
    expect(await db.select().from(schema.surveyResponses)).toHaveLength(0);
    expect((await submit(true)).responseId).toBeTruthy();
  });

  it('validates slider intervals, retains zero and only unlocks masked private answers', async () => {
    const s1 = await createMutualSurvey(U1, '分數');
    const s2 = await createMutualSurvey(U2, '個資');
    const id1 = await getQuestionId(s1);
    const id2 = await getQuestionId(s2);
    await db.update(schema.surveyQuestions).set({ type: 'rating',
      config: { variant: 'slider', scaleStart: 0, maxRating: 100, step: 5 } }).where(eq(schema.surveyQuestions.id, id1));
    await db.update(schema.surveyQuestions).set({ config: { encrypted: true } }).where(eq(schema.surveyQuestions.id, id2));
    await enqueue(U1, s1);
    await enqueue(U2, s2);
    await service.matchWaitingPairs();
    const [pair] = await db.select().from(schema.mutualPairs);
    await service.submitMutualResponse(pair.id, U1, [{ questionId: id2, textAnswer: '私密測試' }]);
    await expect(service.submitMutualResponse(pair.id, U2, [{ questionId: id1, ratingValue: 72 }])).rejects.toThrow('間距');
    await service.submitMutualResponse(pair.id, U2, [{ questionId: id1, ratingValue: 0 }]);
    const [privateRow] = await db.select().from(schema.responseAnswers).where(eq(schema.responseAnswers.questionId, id2));
    expect(privateRow.textAnswer).toMatch(/^v1:/);
    expect((await service.getPairWithSurvey(pair.id, U1)).unlocked?.questions[0].answer?.ratingValue).toBe(0);
    expect((await service.getPairWithSurvey(pair.id, U2)).unlocked?.questions[0].answer?.textAnswer).toBe(ENCRYPTED_ANSWER_PLACEHOLDER);
  });

  it('12. reEnqueueSurvey: 退件後重新進池，須等未填過的對手', async () => {
    const s1 = await createMutualSurvey(U1, 'U1 survey');
    const s2 = await createMutualSurvey(U2, 'U2 survey');
    await enqueue(U1, s1);
    await enqueue(U2, s2);
    await service.matchWaitingPairs();
    const [pair] = await db.select().from(schema.mutualPairs);
    const q2Id = await getQuestionId(s2);

    qualityAudit.setStatus('rejected');
    qualityAudit.setScore(10);
    await expect(
      service.submitMutualResponse(pair.id, U1, [{ questionId: q2Id, textAnswer: 'gg' }]),
    ).rejects.toThrow(BadRequestException);

    // U1 的退件仍佔用每人每問卷的唯一作答名額，不能再配回 U2。
    qualityAudit.setStatus('passed');
    notifications.reset();
    const result = await service.reEnqueueSurvey(U1, s1);
    expect((await service.getPairWithSurvey(result.pairId, U1)).pair.status).toBe('waiting');
    expect(await service.getPoolStats(U1)).toEqual({ waiting: 2, myWaiting: 1 });
    expect(notifications.calls).toHaveLength(0);
    expect(await service.listAvailablePool(U1)).toEqual([]);
    expect(await service.listAvailablePool(U2)).toEqual([]);
    await expect(service.matchByCode(U1, s2)).rejects.toThrow(BadRequestException);
    await expect(service.matchByCode(U2, s1)).rejects.toThrow(BadRequestException);

    // 下一位合適受試者仍可配對及交卷，原退件紀錄不變。
    const s3 = await createMutualSurvey(U3, '新對手');
    const { pairId } = await service.reEnqueueSurvey(U3, s3);
    const { pair: matched } = await service.getPairWithSurvey(pairId, U3);
    expect(matched).toMatchObject({ status: 'matched', aSurveyId: s2, bSurveyId: s3 });
    expect(notifications.calls.filter(c => c.title === '互惠配對成功')).toHaveLength(2);
    await service.submitMutualResponse(pairId, U3, [{ questionId: q2Id, textAnswer: '新對手的回答' }]);
    await service.submitMutualResponse(pairId, U2, [{ questionId: await getQuestionId(s3), textAnswer: '回覆新對手' }]);
    expect((await service.getPairWithSurvey(pairId, U2)).unlocked?.questions[0].answer?.textAnswer).toBe('新對手的回答');
    const [old] = await db.select().from(schema.surveyResponses).where(eq(schema.surveyResponses.respondentId, U1));
    expect(old.status).toBe('rejected');
  });

  it.each([U1, U2])('指定配對及清單排除任一方已有作答的組合 (%s)', async userId => {
    const mine = await createMutualSurvey(U1, '我的問卷');
    const theirs = await createMutualSurvey(U2, '對方問卷');
    await db.insert(schema.surveyResponses).values({
      surveyId: userId === U1 ? theirs : mine, respondentId: userId, status: 'submitted',
    });
    await enqueue(U1, mine);
    const code = await enqueue(U2, theirs);
    expect(await service.listAvailablePool(U1)).toEqual([]);
    expect(await service.listAvailablePool(U2)).toEqual([]);
    await expect(service.matchByCode(U1, code)).rejects.toThrow(BadRequestException);
    await expect(service.matchByCode(U2, mine)).rejects.toThrow(BadRequestException);
    expect(await service.getPoolStats(U1)).toEqual({ waiting: 2, myWaiting: 1 });
    expect(notifications.calls).toHaveLength(0);
  });

  it('同一人有多份問卷時，指定配對使用對方尚未回答的第一份', async () => {
    const old = await createMutualSurvey(U1, '已填');
    const fresh = await createMutualSurvey(U1, '新問卷');
    const target = await createMutualSurvey(U2, '對方問卷');
    await db.insert(schema.surveyResponses).values({ surveyId: old, respondentId: U2, status: 'submitted' });
    await enqueue(U1, old);
    const freshId = await enqueue(U1, fresh);
    const code = await enqueue(U2, target);
    expect((await service.listAvailablePool(U1)).map(item => item.id)).toEqual([code]);
    expect(await service.matchByCode(U1, code)).toEqual({ pairId: freshId });
    expect((await service.getPairWithSurvey(freshId, U2)).survey?.id).toBe(fresh);
  });

  it('同類別對手已作答時自動配對繼續找不同類別的可填者', async () => {
    const a = await createMutualSurvey(U1, '第一份');
    const b = await createMutualSurvey(U2, '同類別');
    const c = await createMutualSurvey(U3, '不同類別');
    await client.query("UPDATE surveys SET category = 'academic' WHERE id IN ($1, $2)", [a, b]);
    await db.insert(schema.surveyResponses).values({ surveyId: a, respondentId: U2, status: 'submitted' });
    const id = await enqueue(U1, a);
    await enqueue(U2, b);
    await enqueue(U3, c);
    await service.matchWaitingPairs();
    expect((await service.getPairWithSurvey(id, U1)).pair.bSurveyId).toBe(c);
    expect((await service.listMyPairs(U2))[0].status).toBe('waiting');
  });

  it('15. reEnqueueSurvey: 進池時池中有對手 → 立即配對 + 通知雙方', async () => {
    const s1 = await createMutualSurvey(U1, 'U1 survey');
    const s2 = await createMutualSurvey(U2, 'U2 survey');

    // U2 先進池（用低層 enqueue helper，不走 on-demand matching）
    await enqueue(U2, s2);

    // U1 用 reEnqueueSurvey 進池 → on-demand match 應立即配到 U2
    notifications.reset();
    const result = await service.reEnqueueSurvey(U1, s1);
    expect((await service.getPairWithSurvey(result.pairId, U1)).pair.status).toBe('matched');

    // U2's pair is "a" (older createdAt → survives as matched), U1's pair is "b" (deleted)
    const all = await db.select().from(schema.mutualPairs);
    const matchedPair = all.find((p) => p.status === 'matched');
    expect(matchedPair).toBeTruthy();
    const userIds = [matchedPair?.aUserId, matchedPair?.bUserId];
    expect(userIds).toContain(U1);
    expect(userIds).toContain(U2);

    const matchNotifs = notifications.calls.filter((c) => c.title === '互惠配對成功');
    expect(matchNotifs.length).toBe(2);
    expect(matchNotifs.some((n) => n.userId === U1)).toBe(true);
    expect(matchNotifs.some((n) => n.userId === U2)).toBe(true);
  });

  it.each(['matched', 'a_done', 'b_done'] as const)(
    'B 方問卷在 %s 時不可從舊配對再進池或占用第三人的名額',
    async status => {
      const { id, b } = await matchForSubmission(true);
      if (status !== 'matched') {
        await service.submitProof(id, status === 'a_done' ? U1 : U2, 'https://example.test/done.png');
      }
      await enqueue(U3, await createExternalSurvey(U3, '等待者'));
      notifications.reset();

      await expect(service.reEnqueueSurvey(U2, b)).rejects.toThrow(/已在配對池中/);
      expect((await service.getPairWithSurvey(id, U2)).pair.status).toBe(status);
      expect(await service.listMyPairs(U2)).toHaveLength(1);
      expect((await service.listMyPairs(U3))[0].status).toBe('waiting');
      expect(notifications.calls).toHaveLength(0);
    },
  );

  it('同一份問卷同時重新進池只新增一個名額，另一次提示已在池中', async () => {
    const surveyId = await createMutualSurvey(U1, '重新配對');
    const results = await Promise.allSettled([
      service.reEnqueueSurvey(U1, surveyId), service.reEnqueueSurvey(U1, surveyId),
    ]);
    expect(results.filter(r => r.status === 'fulfilled')).toHaveLength(1);
    const error = results.find(r => r.status === 'rejected')?.reason;
    expect(error).toBeInstanceOf(BadRequestException);
    expect(error.message).toMatch(/已在配對池中/);
    expect(await service.getPoolStats(U1)).toEqual({ waiting: 1, myWaiting: 1 });
  });

  it('退件通知期間對方已手動進池並配對為 B 方，後續自動進池不再建立重複名額', async () => {
    const { id, b } = await matchForSubmission(false);
    const survivor = await enqueue(U3, await createMutualSurvey(U3, '第三人的問卷'));
    qualityAudit.setStatus('rejected');
    qualityAudit.setScore(20);
    const notify = vi.spyOn(notificationsService, 'create').mockImplementationOnce(async () => {
      await service.reEnqueueSurvey(U2, b);
    });
    try {
      await expect(service.submitMutualResponse(id, U1, [
        { questionId: await getQuestionId(b), textAnswer: '模擬低品質回答' },
      ])).rejects.toThrow(/品質未達標/);
    } finally {
      notify.mockRestore();
    }
    expect((await service.getPairWithSurvey(survivor, U2)).pair.bSurveyId).toBe(b);
    expect(await service.getPoolStats(U2)).toEqual({ waiting: 0, myWaiting: 0 });
  });

  it('已完成互評流程的 B 方問卷可正常排隊，回傳可讀取的等待編號', async () => {
    const { id, b } = await matchForSubmission(true);
    await service.submitProof(id, U1, 'https://example.test/a.png');
    await service.submitProof(id, U2, 'https://example.test/b.png');
    const { pairId } = await service.reEnqueueSurvey(U2, b);
    expect((await service.getPairWithSurvey(pairId, U2)).pair).toMatchObject({ status: 'waiting', aSurveyId: b });
  });

  it('13. reEnqueueSurvey: 已在 active 池中 → BadRequest', async () => {
    const s1 = await createMutualSurvey(U1, 'U1 survey');
    await enqueue(U1, s1);

    await expect(service.reEnqueueSurvey(U1, s1)).rejects.toThrow(BadRequestException);
  });

  it('14. reEnqueueSurvey: 非自己問卷 → Forbidden', async () => {
    const s1 = await createMutualSurvey(U1, 'U1 survey');
    // U2 想重 enqueue U1 的問卷
    await expect(service.reEnqueueSurvey(U2, s1)).rejects.toThrow(/無權/);
  });

  async function matchForSubmission(external: boolean) {
    const create = external ? createExternalSurvey : createMutualSurvey;
    const a = await create(U1, '第一份');
    const b = await create(U2, '第二份');
    const id = await enqueue(U1, a);
    await enqueue(U2, b);
    await service.matchWaitingPairs();
    notifications.reset();
    return { id, a, b };
  }

  it('互惠待複核不解鎖或發獎，並行核准只生效一次', async () => {
    const { id, a, b } = await matchForSubmission(false);
    const grantChance = vi.fn().mockResolvedValue(undefined);
    const adjust = vi.fn().mockResolvedValue(61);
    const reviewer = new MutualService(db as unknown as AppDb, notificationsService, qualityAuditService,
      { adjust } as unknown as ReputationService, { grantChance } as unknown as SpinService);
    qualityAudit.setStatus('suspicious');
    const answers = [{ questionId: await getQuestionId(b), textAnswer: '待複核的一份回答' }];
    const { responseId } = await reviewer.submitMutualResponse(id, U1, answers);
    await expect(reviewer.submitMutualResponse(id, U1, answers)).rejects.toThrow(/已提交/);
    expect((await reviewer.listMyPairs(U1))[0].nextAction).toBe('review_pending');
    qualityAudit.setStatus('passed');
    await service.submitMutualResponse(id, U2, [{ questionId: await getQuestionId(a), textAnswer: '別人的作答' }]);
    expect((await reviewer.getPairWithSurvey(id, U1)).unlocked).toBeNull();
    expect((await reviewer.getPairWithSurvey(id, U2)).pair.aResponseId).toBeNull();
    expect(adjust).not.toHaveBeenCalled();
    expect(grantChance).not.toHaveBeenCalled();
    const results = await Promise.allSettled([reviewer.reviewIfMutual(responseId, true), reviewer.reviewIfMutual(responseId, true)]);
    expect(results.filter(r => r.status === 'fulfilled')).toHaveLength(1);
    expect((await reviewer.getPairWithSurvey(id, U1)).unlocked).toBeTruthy();
    expect(adjust).toHaveBeenCalledOnce();
    expect(grantChance).toHaveBeenCalledOnce();
  });

  it('人工退件只重新排入對方，遮蔽審核註記且不重複扣分', async () => {
    const { id, a } = await matchForSubmission(false);
    qualityAudit.setStatus('suspicious');
    const { responseId } = await service.submitMutualResponse(id, U2, [{ questionId: await getQuestionId(a), textAnswer: '等待審核' }]);
    await service.reviewIfMutual(responseId, false, '本人信箱 test@example.com');
    await expect(service.reviewIfMutual(responseId, true)).rejects.toThrow();
    expect((await service.getPairWithSurvey(id, U2)).pair.status).toBe('cancelled');
    expect(await service.getPoolStats(U1)).toEqual({ waiting: 1, myWaiting: 1 });
    expect(repCalls.map(c => c.delta)).toEqual([-3]);
    expect(JSON.stringify((await db.select().from(schema.surveyResponses))[0].suspiciousFlags)).not.toContain('test@example.com');
  });

  it('互惠退件受信譽下限限制，複核申訴只記錄實扣分數', async () => {
    const { id, a } = await matchForSubmission(false);
    await db.insert(schema.respondentProfiles).values({ userId: U2, reputationScore: 1 });
    const real = new MutualService(db as unknown as AppDb, notificationsService, qualityAuditService,
      new ReputationService(db as unknown as AppDb));
    qualityAudit.setStatus('suspicious');
    const { responseId } = await real.submitMutualResponse(id, U2, [{ questionId: await getQuestionId(a), textAnswer: '等待複核' }]);
    await real.reviewIfMutual(responseId, false);
    const [row] = await db.select().from(schema.surveyResponses).where(eq(schema.surveyResponses.id, responseId));
    expect(row.qualityBreakdown).toMatchObject({ reputationDebit: 1 });
  });

  it('逾時後複核不復活配對或發獎', async () => {
    const { id, b } = await matchForSubmission(false);
    qualityAudit.setStatus('suspicious');
    const { responseId } = await service.submitMutualResponse(id, U1, [{ questionId: await getQuestionId(b), textAnswer: '等待審核' }]);
    await db.update(schema.mutualPairs).set({ expiresAt: new Date(0) });
    await service.doExpireOverduePairs();
    await service.reviewIfMutual(responseId, true);
    expect((await service.getPairWithSurvey(id, U1)).pair.status).toBe('expired');
    expect(repCalls).toHaveLength(0);
  });

  it('私密截圖以配對隔離、雙方完成才解鎖，到期即使尚未清理也不可讀',async()=>{
    const {id}=await matchForSubmission(true);
    const image=await sharp({create:{width:160,height:120,channels:3,background:'white'}}).jpeg().toBuffer();
    await expect(service.submitImage(id,U3,image)).rejects.toThrow();
    await expect(service.submitImage(id,U1,Buffer.from('bad'))).rejects.toThrow();
    await service.submitImage(id,U1,image);
    const mine=await service.readImage(id,U1,'a');
    expect((await sharp(mine).metadata()).format).toBe('webp');
    const stored=await client.query<{ciphertext:string}>('select ciphertext from mutual_private_images');
    expect(stored.rows[0].ciphertext).not.toContain(mine.toString('base64'));
    await expect(service.readImage(id,U2,'a')).rejects.toThrow();
    await expect(service.submitImage(id,U1,image)).rejects.toThrow();
    await service.submitImage(id,U2,image);
    expect(await service.readImage(id,U2,'a')).toEqual(mine);
    await expect(service.readImage(id,U3,'a')).rejects.toThrow();
    await client.exec("UPDATE mutual_private_images SET expires_at=now()-interval '1 minute'");
    await expect(service.readImage(id,U1,'a')).rejects.toThrow();
    vi.stubEnv('USE_PG_MEM','true');
    try { await service.purgeProofImages(); } finally { vi.unstubAllEnvs(); }
    expect((await client.query('select * from mutual_private_images')).rows).toHaveLength(0);
  });

  it('雙方都上傳後才能查看對方截圖，互評前隱藏對方評分', async () => {
    const { id } = await matchForSubmission(true);
    await expect(service.submitProof(id, U1, 'https://abc:pw@example.test/')).rejects.toThrow(/帳密/);
    const link = 'https://example.test/proof.png';
    await service.submitProof(id, U1, link);
    const before = await service.getPairWithSurvey(id, U2);
    expect(before.pair.aProofUrl).toBeNull();
    expect(before.survey).not.toHaveProperty('surveyorId');
    await service.submitProof(id, U2, 'https://example.test/b.png');
    await service.rateOther(id, U1, 4);
    expect((await service.getPairWithSurvey(id, U2)).pair).toMatchObject({ aProofUrl: link, aRating: null });
  });

  it('站內互惠不可用截圖取代答案，拒絕後仍可正常填答', async () => {
    const { id, b } = await matchForSubmission(false);
    await expect(service.submitProof(id, U1, 'https://example.test/a.png')).rejects.toThrow(/站內/);
    expect((await service.getPairWithSurvey(id, U1)).pair).toMatchObject({
      status: 'matched', aProofUrl: null, aFilledAt: null,
    });
    expect(notifications.calls).toHaveLength(0);
    await service.submitMutualResponse(id, U1, [{ questionId: await getQuestionId(b), textAnswer: '站內正常作答' }]);
    expect((await service.getPairWithSurvey(id, U1)).pair.status).toBe('a_done');
  });

  it('舊外部問卷即使保有站內題目也須使用截圖，不能產生站內作答或信譽加分', async () => {
    const { id, a } = await matchForSubmission(true);
    await client.query("INSERT INTO survey_questions (survey_id, type, title, sort_order) VALUES ($1, 'text', '舊題', 0)", [a]);
    await expect(service.submitMutualResponse(id, U2, [
      { questionId: await getQuestionId(a), textAnswer: '舊的站內題目' },
    ])).rejects.toThrow(/截圖/);
    expect(await db.select().from(schema.surveyResponses)).toHaveLength(0);
    expect(repCalls).toHaveLength(0);
    expect(notifications.calls).toHaveLength(0);
    expect((await service.submitProof(id, U2, 'https://example.test/b.png')).status).toBe('b_done');
  });

  it('停權期間不能以截圖完成外部互惠', async () => {
    const { id } = await matchForSubmission(true);
    await client.query("INSERT INTO respondent_profiles (user_id, suspended_until) VALUES ($1, now() + interval '1 day')", [U2]);
    await expect(service.submitProof(id, U2, 'https://example.test/b.png')).rejects.toThrow(/暫停/);
    expect((await service.getPairWithSurvey(id, U1)).pair.bProofUrl).toBeNull();
    expect(notifications.calls).toHaveLength(0);
  });

  it('排程尚未標記過期時也不可再提交截圖', async () => {
    const { id } = await matchForSubmission(true);
    await db.update(schema.mutualPairs).set({ expiresAt: new Date(Date.now() - 60000) }).where(eq(schema.mutualPairs.id, id));
    await expect(service.submitProof(id, U1, 'https://example.test/a.png')).rejects.toThrow(/結束|過期/);
    expect(notifications.calls).toHaveLength(0);
  });

  it('目標問卷暫停期間不得交截圖，恢復後可重試', async () => {
    const { id, a } = await matchForSubmission(true);
    await db.update(schema.surveys).set({ status: 'paused' }).where(eq(schema.surveys.id, a));
    await expect(service.submitProof(id, U2, 'https://example.test/b.png')).rejects.toThrow(/填答|上架/);
    expect(notifications.calls).toHaveLength(0);
    await db.update(schema.surveys).set({ status: 'published' }).where(eq(schema.surveys.id, a));
    expect((await service.submitProof(id, U2, 'https://example.test/b.png')).status).toBe('b_done');
  });

  it('同時重送兩次截圖只接收一次，不覆寫證明或重複通知', async () => {
    const { id } = await matchForSubmission(true);
    const urls = ['https://example.test/one.png', 'https://example.test/two.png'];
    const results = await Promise.allSettled(urls.map(url => service.submitProof(id, U1, url)));
    expect(results.filter(r => r.status === 'fulfilled')).toHaveLength(1);
    const accepted = results.findIndex(r => r.status === 'fulfilled');
    expect((await service.getPairWithSurvey(id, U1)).pair.aProofUrl).toBe(urls[accepted]);
    expect(notifications.calls).toHaveLength(1);
  });

  it('雙方同時提交截圖仍可解鎖互評', async () => {
    const { id } = await matchForSubmission(true);
    await Promise.all([
      service.submitProof(id, U1, 'https://example.test/a.png'),
      service.submitProof(id, U2, 'https://example.test/b.png'),
    ]);
    expect((await service.getPairWithSurvey(id, U1)).pair.status).toBe('both_done');
    expect(notifications.calls.filter(c => c.title === '互惠雙方都已上傳截圖')).toHaveLength(2);
    await service.rateOther(id, U2, 5);
    expect(repCalls).toHaveLength(1);
  });

  it('站內解鎖不開放截圖互評，不改變對方信譽', async () => {
    const { id, a, b } = await matchForSubmission(false);
    await service.submitMutualResponse(id, U1, [{ questionId: await getQuestionId(b), textAnswer: '第一份實際填答' }]);
    await service.submitMutualResponse(id, U2, [{ questionId: await getQuestionId(a), textAnswer: '第二份實際填答' }]);
    repCalls = [];
    notifications.reset();
    await expect(service.rateOther(id, U2, 5)).rejects.toThrow(/截圖/);
    expect(repCalls).toHaveLength(0);
    expect(notifications.calls).toHaveLength(0);
  });

  it('C3-1. submitProof: 雙方上傳截圖 → both_done', async () => {
    const s1 = await createExternalSurvey(U1, 'EXT 1');
    const s2 = await createExternalSurvey(U2, 'EXT 2');
    await enqueue(U1, s1);
    await enqueue(U2, s2);
    await service.matchWaitingPairs();
    const [pair] = await db.select().from(schema.mutualPairs);

    const r1 = await service.submitProof(pair.id, U1, 'https://img/1.png');
    expect(r1.status).toBe('a_done');
    const r2 = await service.submitProof(pair.id, U2, 'https://img/2.png');
    expect(r2.status).toBe('both_done');

    const [updated] = await db.select().from(schema.mutualPairs).where(eq(schema.mutualPairs.id, pair.id));
    expect(updated.aProofUrl).toBe('https://img/1.png');
    expect(updated.bProofUrl).toBe('https://img/2.png');
  });

  async function completedPairForRating() {
    const { id } = await matchForSubmission(true);
    await service.submitProof(id, U1, 'https://example.test/a.png');
    await service.submitProof(id, U2, 'https://example.test/b.png');
    await db.insert(schema.respondentProfiles).values([U1, U2].map(userId => ({ userId, reputationScore: 60 })));
    const appDb = db as unknown as AppDb;
    const reputation = new ReputationService(appDb);
    const notify = vi.fn().mockResolvedValue(undefined);
    const ratings = new MutualService(appDb, { create: notify } as unknown as NotificationsService,
      {} as QualityAuditService, reputation);
    return { id, ratings, reputation, notify };
  }

  it.each([
    { from: U1, to: U2, stars: 5, delta: 2 },
    { from: U2, to: U1, stars: 1, delta: -3 },
    { from: U1, to: U2, stars: 3, delta: 0 },
  ])('同一人同時送出兩次 $stars 星互評，只接受一次並只通知一次', async ({ from, to, stars, delta }) => {
    const { id, ratings, notify } = await completedPairForRating();
    const results = await Promise.allSettled([
      ratings.rateOther(id, from, stars), ratings.rateOther(id, from, stars),
    ]);
    expect(results.filter(r => r.status === 'fulfilled')).toHaveLength(1);
    const rejected = results.find(r => r.status === 'rejected');
    expect(rejected?.reason).toBeInstanceOf(BadRequestException);
    expect(rejected?.reason.message).toMatch(/已經評過/);
    const [profile] = await db.select().from(schema.respondentProfiles).where(eq(schema.respondentProfiles.userId, to));
    expect(profile.reputationScore).toBe(60 + delta);
    const history = await db.select().from(schema.reputationHistory);
    expect(history).toEqual(delta ? [expect.objectContaining({ userId: to, delta, newScore: 60 + delta })] : []);
    expect(notify).toHaveBeenCalledOnce();
    expect(notify).toHaveBeenCalledWith(expect.objectContaining({ userId: to, metadata: { pairId: id } }));
  });

  it.each([false, true])('交卷通知寫入失敗不影響成功回覆、另一方通知或轉盤機會（雙方完成 %s）', async bothDone => {
    const { id, a, b } = await matchForSubmission(false);
    if (bothDone) {
      await service.submitMutualResponse(id, U1, [{ questionId: await getQuestionId(b), textAnswer: '第一位先完成' }]);
    }
    const notify = vi.fn().mockRejectedValueOnce(new Error('模擬通知失敗')).mockResolvedValue(undefined);
    const grantChance = vi.fn().mockResolvedValue(undefined);
    const submitter = new MutualService(
      db as unknown as AppDb, { create: notify } as unknown as NotificationsService,
      qualityAuditService, { adjust: vi.fn().mockResolvedValue(61) } as unknown as ReputationService,
      { grantChance } as unknown as SpinService,
    );
    const answers = [{ questionId: await getQuestionId(a), textAnswer: '第二位的作答' }];
    const result = await submitter.submitMutualResponse(id, U2, answers);
    const { pair } = await service.getPairWithSurvey(id, U2);
    expect(pair).toMatchObject({ status: bothDone ? 'both_done' : 'b_done', bResponseId: result.responseId });
    await expect(submitter.submitMutualResponse(id, U2, answers)).rejects.toThrow(BadRequestException);
    expect(grantChance).toHaveBeenCalledOnce();
    expect(grantChance).toHaveBeenCalledWith(U2, 1, expect.any(String));
    expect(notify.mock.calls.map(([dto]) => dto.userId)).toEqual(bothDone ? [U1, U2] : [U1]);
  });

  it('截圖通知寫入失敗仍能提交雙方證明，並繼續通知下一位', async () => {
    const { id } = await matchForSubmission(true);
    const notify = vi.spyOn(notificationsService, 'create')
      .mockRejectedValueOnce(new Error('模擬第一份通知失敗'))
      .mockRejectedValueOnce(new Error('模擬解鎖通知失敗'));
    try {
      expect((await service.submitProof(id, U1, 'https://example.test/1.png')).status).toBe('a_done');
      expect((await service.submitProof(id, U2, 'https://example.test/2.png')).status).toBe('both_done');
      expect(notify.mock.calls.map(([dto]) => dto.userId)).toEqual([U2, U1, U2]);
      expect(notifications.calls).toMatchObject([{ userId: U2, title: '互惠雙方都已上傳截圖' }]);
    } finally {
      notify.mockRestore();
    }
  });

  it('互評通知寫入失敗時保留已完成的評分與唯一信譽紀錄', async () => {
    const { id, ratings, notify } = await completedPairForRating();
    notify.mockRejectedValueOnce(new Error('模擬通知失敗'));
    await expect(ratings.rateOther(id, U1, 5)).resolves.toMatchObject({ pairId: id, rating: 5 });
    await expect(ratings.rateOther(id, U1, 5)).rejects.toThrow(/已經評過/);
    expect(await db.select().from(schema.reputationHistory)).toMatchObject([{ userId: U2, delta: 2 }]);
    expect(notify).toHaveBeenCalledOnce();
  });

  it('到期通知寫入失敗不影響另一方通知及後續配對清理', async () => {
    await matchForSubmission(false);
    await matchForSubmission(true);
    await db.update(schema.mutualPairs).set({ expiresAt: new Date(Date.now() - 60_000) });
    const notify = vi.spyOn(notificationsService, 'create').mockRejectedValueOnce(new Error('模擬通知失敗'));
    try {
      await service.expireOverduePairs();
      await service.expireOverduePairs();
      expect((await db.select().from(schema.mutualPairs)).map(p => p.status)).toEqual(['expired', 'expired']);
      expect(notify.mock.calls.map(([dto]) => dto.userId).sort()).toEqual([U1, U1, U2, U2]);
      expect(notifications.calls).toHaveLength(3);
    } finally {
      notify.mockRestore();
    }
  });

  it('雙方同時互評能各自留下評分和對方的信譽紀錄', async () => {
    const { id, ratings, notify } = await completedPairForRating();
    await Promise.all([ratings.rateOther(id, U1, 4), ratings.rateOther(id, U2, 2)]);
    const [pair] = await db.select().from(schema.mutualPairs).where(eq(schema.mutualPairs.id, id));
    expect(pair).toMatchObject({ aRating: 4, bRating: 2 });
    const history = await db.select().from(schema.reputationHistory).orderBy(schema.reputationHistory.userId);
    expect(history).toMatchObject([{ userId: U1, delta: -3, newScore: 57 }, { userId: U2, delta: 2, newScore: 62 }]);
    expect(notify).toHaveBeenCalledTimes(2);
  });

  it('信譽寫入失敗時一併回滾評分與紀錄，保留重試機會', async () => {
    const { id, ratings, reputation, notify } = await completedPairForRating();
    const adjust = reputation.adjust.bind(reputation);
    vi.spyOn(reputation, 'adjust').mockImplementationOnce(async (...args) => {
      await adjust(...args);
      throw new Error('模擬信譽寫入中斷');
    });
    await expect(ratings.rateOther(id, U2, 5)).rejects.toThrow('模擬信譽寫入中斷');
    const [pair] = await db.select().from(schema.mutualPairs).where(eq(schema.mutualPairs.id, id));
    expect(pair).toMatchObject({ bRating: null, bRatedAt: null });
    const [profile] = await db.select().from(schema.respondentProfiles).where(eq(schema.respondentProfiles.userId, U1));
    expect(profile.reputationScore).toBe(60);
    expect(await db.select().from(schema.reputationHistory)).toHaveLength(0);
    expect(notify).not.toHaveBeenCalled();
    await ratings.rateOther(id, U2, 5);
    expect(await db.select().from(schema.reputationHistory)).toMatchObject([{ userId: U1, delta: 2, newScore: 62 }]);
    expect(notify).toHaveBeenCalledOnce();
  });

  it('C3-2. rateOther: 5 星 → 對方 +2, 2 星 → 對方 -3', async () => {
    const s1 = await createExternalSurvey(U1, 'EXT 1');
    const s2 = await createExternalSurvey(U2, 'EXT 2');
    await enqueue(U1, s1);
    await enqueue(U2, s2);
    await service.matchWaitingPairs();
    const [pair] = await db.select().from(schema.mutualPairs);
    await service.submitProof(pair.id, U1, 'https://img/1.png');
    await service.submitProof(pair.id, U2, 'https://img/2.png');

    repCalls = [];
    await service.rateOther(pair.id, U1, 5); // A 給 B 5 星 → B +2
    await service.rateOther(pair.id, U2, 2); // B 給 A 2 星 → A -3

    const bPlus = repCalls.find((c) => c.userId === pair.bUserId && c.delta === 2);
    const aMinus = repCalls.find((c) => c.userId === pair.aUserId && c.delta === -3);
    expect(bPlus).toBeTruthy();
    expect(aMinus).toBeTruthy();
  });

  it('C3-3. rateOther: 未 both_done 不能評', async () => {
    const s1 = await createExternalSurvey(U1, 'EXT 1');
    const s2 = await createExternalSurvey(U2, 'EXT 2');
    await enqueue(U1, s1);
    await enqueue(U2, s2);
    await service.matchWaitingPairs();
    const [pair] = await db.select().from(schema.mutualPairs);
    // 只有 A 上傳 → 還沒 both_done
    await service.submitProof(pair.id, U1, 'https://img/1.png');
    await expect(service.rateOther(pair.id, U1, 5)).rejects.toThrow(/都完成/);
  });

  it('C3-4. rateOther: 不能重複評分', async () => {
    const s1 = await createExternalSurvey(U1, 'EXT 1');
    const s2 = await createExternalSurvey(U2, 'EXT 2');
    await enqueue(U1, s1);
    await enqueue(U2, s2);
    await service.matchWaitingPairs();
    const [pair] = await db.select().from(schema.mutualPairs);
    await service.submitProof(pair.id, U1, 'https://img/1.png');
    await service.submitProof(pair.id, U2, 'https://img/2.png');
    await service.rateOther(pair.id, U1, 4);
    await expect(service.rateOther(pair.id, U1, 5)).rejects.toThrow(/已經評過/);
  });

  it('18. getMyStats: total / byStatus / successRate', async () => {
    const s1 = await createMutualSurvey(U1, 'U1 a');
    const s2 = await createMutualSurvey(U2, 'U2 a');
    const s3 = await createMutualSurvey(U3, 'U3 a');
    await enqueue(U1, s1);
    await enqueue(U2, s2);
    await enqueue(U3, s3);
    await service.matchWaitingPairs();

    // U1 配對到 U2 (依 FIFO), 變成 matched. U3 留 waiting.
    // 再強制 mark one pair as both_done 一個 cancelled
    await client.query(`UPDATE mutual_pairs SET status='both_done' WHERE a_user_id=$1 AND status='matched'`, [U1]);
    // U3 還 waiting (沒對手)
    // 模擬一個 cancelled
    await client.query(`INSERT INTO mutual_pairs (a_user_id, a_survey_id, status) VALUES ($1, $2, 'cancelled')`, [
      U1, await createMutualSurvey(U1, 'U1 b'),
    ]);

    const stats = await service.getMyStats(U1);
    expect(stats.total).toBe(2);
    expect(stats.byStatus.both_done).toBe(1);
    expect(stats.byStatus.cancelled).toBe(1);
    expect(stats.successRate).toBe(50); // 1 both_done / (1+1 terminal) = 50%
  });

  it('19. getPoolStats: count waiting accurate', async () => {
    const s1 = await createMutualSurvey(U1, 'U1');
    const s2 = await createMutualSurvey(U2, 'U2');
    await enqueue(U1, s1);
    await enqueue(U2, s2);

    const stats = await service.getPoolStats(U1);
    expect(stats.waiting).toBe(2);
    expect(stats.myWaiting).toBe(1);
  });

  it('20. reEnqueueSurvey: 非 mutual 問卷 → BadRequest', async () => {
    const r = await client.query<{ id: string }>(
      `INSERT INTO surveys (surveyor_id, title, status, type) VALUES ($1, $2, 'published', 'standard') RETURNING id::text`,
      [U1, 'TEST standard'],
    );
    const sid = r.rows[0].id;
    await expect(service.reEnqueueSurvey(U1, sid)).rejects.toThrow(/僅互惠/);
  });

  // Note: PII filter 是在 SurveysService.publish() 跑的,所以這支測試會在
  //       對應 surveys integration test 補。這邊只測 service 層其他互惠邏輯。

  it('17. listMyPairs 帶上對方 reputation score', async () => {
    // 建 U1 + U2 的 respondent_profile (帶 reputation)
    await client.query(`INSERT INTO respondent_profiles (user_id, reputation_score) VALUES ($1, 75) ON CONFLICT (user_id) DO UPDATE SET reputation_score = 75`, [U1]);
    await client.query(`INSERT INTO respondent_profiles (user_id, reputation_score) VALUES ($1, 88) ON CONFLICT (user_id) DO UPDATE SET reputation_score = 88`, [U2]);
    const s1 = await createMutualSurvey(U1, 'U1 survey');
    const s2 = await createMutualSurvey(U2, 'U2 survey');
    await enqueue(U1, s1);
    await enqueue(U2, s2);
    await service.matchWaitingPairs();

    // U1 視角: other = U2 → reputation 88
    const u1View = await service.listMyPairs(U1);
    expect(u1View.length).toBe(1);
    expect(u1View[0].self.reputationScore).toBe(75);
    expect(u1View[0].other?.reputationScore).toBe(88);

    // U2 視角: other = U1 → reputation 75
    const u2View = await service.listMyPairs(U2);
    expect(u2View[0].other?.reputationScore).toBe(75);
  });

  it('16. matchWaitingPairs: 優先配對同 category', async () => {
    const sAcad1 = await createMutualSurvey(U1, 'U1 academic');
    const sCons1 = await createMutualSurvey(U2, 'U2 consumer');
    const sAcad2 = await createMutualSurvey(U3, 'U3 academic');
    await client.query(`UPDATE surveys SET category = 'academic' WHERE id IN ($1, $2)`, [sAcad1, sAcad2]);
    await client.query(`UPDATE surveys SET category = 'consumer' WHERE id = $1`, [sCons1]);
    await enqueue(U1, sAcad1);
    await enqueue(U2, sCons1);
    await enqueue(U3, sAcad2);

    await service.matchWaitingPairs();

    const pairs = await db.select().from(schema.mutualPairs);
    // U1 (academic) 應跟 U3 (academic) 配對, U2 (consumer) 留 waiting
    const matched = pairs.find((p) => p.status === 'matched');
    const waiting = pairs.find((p) => p.status === 'waiting');
    expect(matched).toBeTruthy();
    expect(waiting).toBeTruthy();
    expect(waiting?.aUserId).toBe(U2);
    const matchedUserIds = [matched!.aUserId, matched!.bUserId];
    expect(matchedUserIds).toContain(U1);
    expect(matchedUserIds).toContain(U3);
  });

  it('排隊時問卷到期，統計、邀請與自動配對均排除該問卷', async () => {
    const surveyId = await createMutualSurvey(U1,'到期');
    const id = await enqueue(U1,surveyId);
    await enqueue(U2,await createMutualSurvey(U2,'仍開放'));
    await client.query("UPDATE surveys SET expires_at=now()-interval '1 hour' WHERE id=$1",[surveyId]);
    expect(await service.getPoolStats(U1)).toEqual({waiting:1,myWaiting:0});
    expect(await service.listAvailablePool(U2)).toHaveLength(0);
    await expect(service.matchByCode(U2,id)).rejects.toThrow('找不到');
    await service.doMatchWaitingPairs();
    expect((await service.listMyPairs(U2))[0].status).toBe('waiting');
    await expect(service.reEnqueueSurvey(U1,surveyId)).rejects.toThrow('到期');
  });

  it('停權排隊者不占用其他人的有效配對', async () => {
    const id=await enqueue(U1,await createMutualSurvey(U1,'暫停'));
    await enqueue(U2,await createMutualSurvey(U2,'甲'));
    await enqueue(U3,await createMutualSurvey(U3,'乙'));
    await client.query("INSERT INTO respondent_profiles (user_id,suspended_until) VALUES ($1, now()+interval '1 day')",[U1]);
    await expect(service.matchByCode(U2,id)).rejects.toThrow('找不到');
    await service.doMatchWaitingPairs();
    expect((await service.listMyPairs(U2))[0].other?.userId).toBe(U3);
  });

  it('配對期限不超過較早截止的問卷，過期後不得補交', async () => {
    const first=await createMutualSurvey(U1,'較短');
    const second=await createMutualSurvey(U2,'較長');
    const end=new Date(Date.now()+60_000);
    await client.query('UPDATE surveys SET expires_at=$1 WHERE id=$2',[end.toISOString(),first]);
    const id=await enqueue(U1,first);
    await enqueue(U2,second);
    await service.doMatchWaitingPairs();
    expect((await service.getPairWithSurvey(id,U2)).pair.expiresAt).toEqual(end);
    await client.query("UPDATE surveys SET expires_at=now()-interval '1 minute' WHERE id=$1",[first]);
    await expect(service.submitMutualResponse(id,U2,[{questionId:await getQuestionId(first),textAnswer:'測試'}])).rejects.toThrow('未開放');
  });

  it('同一方向跨配對並行互評只計一次信譽，通知不提前透露星等',async()=>{
    const {id,ratings,notify}=await completedPairForRating();
    const second=await matchForSubmission(true);
    await service.submitProof(second.id,U1,'https://example.test/second-a.png');
    await service.submitProof(second.id,U2,'https://example.test/second-b.png');
    await expect(ratings.rateOther(id,U1,4.5)).rejects.toThrow('評分');
    const results=await Promise.all([id,second.id].map(key=>ratings.rateOther(key,U1,5)));
    expect(results.map(r=>r.otherReputationDelta).sort()).toEqual([0,2]);
    expect(await db.select().from(schema.reputationHistory)).toHaveLength(1);
    for (const [msg] of notify.mock.calls) {
      expect(msg.metadata).not.toHaveProperty('rating');
      expect(msg.title+msg.body).not.toMatch(/5 星|好評|低評/);
    }
    expect((await ratings.rateOther(second.id,U2,1)).otherReputationDelta).toBe(-3);
  });

  it('15. submitMutualResponse: 被停權者不能填', async () => {
    const s1 = await createMutualSurvey(U1, 'U1 survey');
    const s2 = await createMutualSurvey(U2, 'U2 survey');
    await enqueue(U1, s1);
    await enqueue(U2, s2);
    await service.matchWaitingPairs();
    const [pair] = await db.select().from(schema.mutualPairs);
    const q2Id = await getQuestionId(s2);

    // 把 U1 停權 7 天
    const future = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
    await client.query(
      `INSERT INTO respondent_profiles (user_id, suspended_until, suspended_reason) VALUES ($1, $2, '連續退件停權') ON CONFLICT (user_id) DO UPDATE SET suspended_until = EXCLUDED.suspended_until, suspended_reason = EXCLUDED.suspended_reason`,
      [U1, future.toISOString()],
    );

    await expect(
      service.submitMutualResponse(pair.id, U1, [{ questionId: q2Id, textAnswer: '一段很長的有意義填答內容' }]),
    ).rejects.toThrow(/停權|暫停/);
  });

  it('11. AI 退件 cheater=B → A 的 survey 也能成功重新進池 (partial unique 修)', async () => {
    const s1 = await createMutualSurvey(U1, 'U1 survey');
    const s2 = await createMutualSurvey(U2, 'U2 survey');
    await enqueue(U1, s1);
    await enqueue(U2, s2);
    await service.matchWaitingPairs();
    const [pair] = await db.select().from(schema.mutualPairs);
    const q1Id = await getQuestionId(s1);

    qualityAudit.setStatus('rejected');
    qualityAudit.setScore(15);

    // 由 B (U2) 提交垃圾填答, 預期 cancel + 把 A 的 s1 重新放回池
    await expect(
      service.submitMutualResponse(pair.id, U2, [{ questionId: q1Id, textAnswer: 'gg' }]),
    ).rejects.toThrow(BadRequestException);

    const all = await db.select().from(schema.mutualPairs);
    const cancelled = all.find((p) => p.id === pair.id);
    expect(cancelled?.status).toBe('cancelled');

    const reinserted = all.find((p) => p.aSurveyId === s1 && p.status === 'waiting');
    expect(reinserted).toBeTruthy();
    expect(reinserted?.aUserId).toBe(U1);
  });

  it.each(['both_done', 'cancelled', 'extended'] as const)(
    '到期掃描後配對狀態變更為 %s 時保留最新結果，不送超時通知',
    async change => {
      const { id } = await matchForSubmission(true);
      await service.submitProof(id, U1, 'https://example.test/a.png');
      const past = new Date(Date.now() - 60_000);
      await db.update(schema.mutualPairs).set({ expiresAt: past }).where(eq(schema.mutualPairs.id, id));
      notifications.reset();

      // 在 PGlite 排入掃描及另一筆更新，模擬審核完成、取消或延期先於排程寫回。
      const sweep = service.doExpireOverduePairs();
      await db.update(schema.mutualPairs).set(change === 'extended'
        ? { expiresAt: new Date(Date.now() + 60_000) }
        : change === 'both_done'
          ? { status: change, bFilledAt: past, bProofUrl: 'https://example.test/b.png' }
          : { status: change }
      ).where(eq(schema.mutualPairs.id, id));
      await sweep;

      const [pair] = await db.select().from(schema.mutualPairs).where(eq(schema.mutualPairs.id, id));
      expect(pair.status).toBe(change === 'extended' ? 'a_done' : change);
      expect(notifications.calls).toHaveLength(0);
    },
  );

  it.each([U1, U2])('兩次到期排程重疊時，僅單方已交卷的配對只通知雙方各一次 (%s)', async userId => {
    const { id } = await matchForSubmission(false);
    const survey = (await service.getPairWithSurvey(id, userId)).survey!;
    await service.submitMutualResponse(id, userId, [{ questionId: survey.questions[0].id, textAnswer: '已提交的互惠作答' }]);
    await db.update(schema.mutualPairs).set({ expiresAt: new Date(Date.now() - 60_000) })
      .where(eq(schema.mutualPairs.id, id));
    notifications.reset();

    await Promise.all([service.doExpireOverduePairs(), service.doExpireOverduePairs()]);
    const { pair, unlocked } = await service.getPairWithSurvey(id, userId);
    expect(pair.status).toBe('expired');
    expect(unlocked).toBeNull();
    expect(notifications.calls.filter(c => c.title === '互惠配對超時').map(c => c.userId).sort()).toEqual([U1, U2]);
  });

  it('10. expireOverduePairs: expiresAt 過 → status=expired', async () => {
    const s1 = await createMutualSurvey(U1, 'U1');
    const s2 = await createMutualSurvey(U2, 'U2');
    await enqueue(U1, s1);
    await enqueue(U2, s2);
    await service.matchWaitingPairs();

    // 把 expiresAt 拉到過去
    const past = new Date(Date.now() - 60_000);
    await client.query(`UPDATE mutual_pairs SET expires_at = $1 WHERE status = 'matched'`, [past.toISOString()]);

    notifications.reset();
    await service.expireOverduePairs();

    const [pair] = await db.select().from(schema.mutualPairs);
    expect(pair.status).toBe('expired');

    const expiredNotifs = notifications.calls.filter((c) => c.title === '互惠配對超時');
    expect(expiredNotifs.length).toBe(2);
  });
});

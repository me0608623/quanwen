import { randomUUID } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { expect, it, vi } from 'vitest';
import { CryptoService } from '../common/crypto.service';
import type { AppDb } from '../db';
import * as schema from '../db/schema';
import { FILL_DRAFTS_DDL } from '../db/fill-drafts';
import { WORK_QUEUE_DDL, WorkQueue } from '../db/work-queue';
import { FULL_SCHEMA_DDL } from '../test-helpers/pglite-ddl';
import { FillDraftStore } from './fill-draft.store';
import { ResponsesService } from './responses.service';

it('isolates drafts, rejects stale edits and redeems a guest code once without cloning a submission', async () => {
  vi.stubEnv('USE_PG_MEM', 'true');
  const pg = new PGlite();
  try {
    await pg.exec(FULL_SCHEMA_DDL + FILL_DRAFTS_DDL + WORK_QUEUE_DDL);
    const db = drizzle(pg, { schema }) as unknown as AppDb;
    const [owner, member] = await db.insert(schema.users).values(
      (['surveyor', 'respondent'] as const).map(role => ({
        role, displayName: role, email: role + '@test.local',
      }))).returning();
    const [{ id }] = await db.insert(schema.surveys).values({
      title: '續答測試', surveyorId: owner.id, status: 'published', rewardPoints: 0, targetCount: 10,
    }).returning();
    const [q, secret] = await db.insert(schema.surveyQuestions).values([false, true].map((encrypted, sortOrder) => ({
      surveyId: id, type: 'text' as const, title: '答案', sortOrder, isRequired: !encrypted, config: { encrypted },
    }))).returning();
    const crypto = new CryptoService();
    const drafts = new FillDraftStore(db, crypto);
    const noop = vi.fn().mockResolvedValue(undefined);
    const service = new ResponsesService(db,
      { evaluate: () => ({ score: 0, flags: [] }) } as never,
      { issueReward: noop } as never, {} as never, { create: noop, sendRespondentThankYou: noop } as never,
      {} as never, {} as never, {} as never, crypto, undefined, new WorkQueue(db), drafts);
    vi.spyOn(service, 'drainAudits').mockResolvedValue(undefined);
    const [contact] = await db.insert(schema.surveyQuestions).values({
      surveyId: id, type: 'text', title: '聯絡電話', sortOrder: 2, isRequired: false,
    }).returning();
    const form = await service.getPublicSurvey(id, member.id);
    expect(form.questions.find(field => field.id === contact.id)?.config).toMatchObject({ omitFromDraft: true });
    for (const key of [contact.id, contact.id + '-Comment']) {
      await expect(service.fillDraft(id, {
        op: 'save', scope: form.recoveryId!, revision: randomUUID(), base: null,
        snapshot: { startedAt: new Date().toISOString(), answers: { [key]: '不可暫存' } },
      }, member.id)).rejects.toMatchObject({ status: 400 });
    }
    await pg.query('DELETE FROM survey_questions WHERE id=$1', [contact.id]);
    const scope = (await service.getPublicSurvey(id, member.id)).recoveryId!;
    const snap = { startedAt: new Date().toISOString(), page: 'p2', answers: { [q.id]: '雲端測試答案' } };
    const save = { op: 'save' as const, base: null, scope, revision: randomUUID(), snapshot: snap };
    const read = { op: 'read' as const, scope };
    await expect(service.fillDraft(id, { ...save, snapshot: { ...snap, answers: { [secret.id]: '不應暫存' } } }, member.id))
      .rejects.toMatchObject({ status: 400 });
    await service.fillDraft(id, save, member.id);
    await service.fillDraft(id, save, member.id);
    expect(JSON.stringify((await pg.query('SELECT * FROM fill_drafts')).rows)).not.toContain('雲端測試答案');
    await expect(service.fillDraft(id, read, owner.id)).rejects.toMatchObject({ status: 412 });
    await expect(service.fillDraft(id, read, member.id)).resolves.toMatchObject({ snapshot: snap, revision: save.revision });
    const list = { pending: [], transfers: [] };
    const summary = await service.unfinished(list, member.id);
    expect(summary).toMatchObject([{ id, title: '續答測試', answered: 1, total: 2, unsynced: false }]);
    expect(Object.keys(summary[0]).sort()).toEqual(['answered', 'closesFirst', 'expiresAt', 'id', 'title', 'total', 'unsynced', 'updatedAt']);
    expect(summary[0].expiresAt - summary[0].updatedAt).toBe(86400000);
    expect(await service.unfinished(list, owner.id)).toEqual([]);
    await pg.exec("UPDATE surveys SET auto_close_at=now()+interval '20 minutes'");
    expect(await service.unfinished(list, member.id)).toMatchObject([{ closesFirst: true }]);
    await pg.exec("UPDATE surveys SET auto_close_at=now()-interval '1 minute'");
    expect(await service.unfinished(list, member.id)).toEqual([]);
    await pg.exec("UPDATE surveys SET auto_close_at=NULL, title='新版本'");
    expect(await service.unfinished(list, member.id)).toEqual([]);
    await pg.exec("UPDATE surveys SET title='續答測試'");
    const next = { ...save, revision: randomUUID() };
    await expect(service.fillDraft(id, next, member.id)).rejects.toMatchObject({ status: 412 });
    await service.fillDraft(id, { ...next, base: save.revision, snapshot: null }, member.id);
    expect(await service.fillDraft(id, read, member.id)).toMatchObject({ snapshot: null, revision: next.revision });
    expect(await service.unfinished(list, member.id)).toEqual([]);
    const token = randomUUID();
    const second = randomUUID();
    const guest = await service.getPublicSurvey(id, undefined, token);
    const guestScope = guest.recoveryId!;
    const destScope = (await service.getPublicSurvey(id, undefined, second)).recoveryId!;
    const progress = { answered: 1, total: 1 };
    const guestSave = { ...save, scope: guestScope, snapshot: { ...snap, progress } };
    const offline = { ...list, pending: [{ id, scope: guestScope, time: Date.now(), revision: save.revision, progress }] };
    expect(await service.unfinished(offline, undefined, token)).toMatchObject([{ id, unsynced: true }]);
    expect(await service.unfinished(offline, undefined, second)).toEqual([]);
    await service.fillDraft(id, guestSave, undefined, token);
    expect(await service.unfinished(offline, undefined, token)).toMatchObject([{ id, ...progress, unsynced: false }]);
    expect(await service.unfinished(list, undefined, second)).toEqual([]);
    const issue = { op: 'issue' as const, revision: save.revision, scope: guestScope };
    const expired = await service.fillDraft(id, issue, undefined, token);
    if (!('code' in expired) || !expired.code) throw new Error('Missing expiring transfer code');
    await pg.exec("UPDATE fill_drafts SET code_until=now()-interval '1 minute' WHERE code_hash IS NOT NULL");
    await expect(service.fillDraft(id, { op: 'redeem', code: expired.code, scope: destScope }, undefined, second))
      .rejects.toMatchObject({ status: 400 });
    const issued = await service.fillDraft(id, issue, undefined, token);
    if (!('code' in issued) || !issued.code) throw new Error('Missing transfer code');
    const { code } = issued;
    expect(code).toHaveLength(20);
    expect(JSON.stringify((await pg.query('SELECT * FROM fill_drafts')).rows)).not.toContain(code);
    const redeem = { op: 'redeem' as const, code, scope: destScope };
    const redeemed = await service.fillDraft(id, redeem, undefined, second);
    if (!('token' in redeemed) || !redeemed.token) throw new Error('Missing transferred token');
    const alias = redeemed.token;
    expect(alias).not.toContain(token);
    expect(alias.length).toBeLessThan(256);
    const transferred = { ...list, transfers: [{ id, token: alias }] };
    expect(await service.unfinished(transferred, undefined, second)).toMatchObject([{ id, ...progress }]);
    expect(await service.unfinished({ ...list, transfers: [{ id: randomUUID(), token: alias }] }, undefined, second)).toEqual([]);
    await expect(service.fillDraft(id, redeem, undefined, second)).rejects.toMatchObject({ status: 400 });
    expect(() => drafts.guest(randomUUID(), alias)).toThrow();
    expect(await service.fillDraft(id, { ...read, scope: guestScope }, undefined, alias)).toMatchObject({ snapshot: snap });
    const answers = [{ questionId: q.id, textAnswer: '建議' }];
    await expect(service.submitPublicResponse(id, { answers, draft: { scope: guestScope, revision: null } }, alias))
      .rejects.toMatchObject({ status: 412 });
    await expect(service.submitPublicResponse(id, { answers }, alias)).rejects.toMatchObject({ status: 412 });
    expect(await service.receipt(id, undefined, token)).toEqual({ submitted: false });
    await service.submitPublicResponse(id, { answers, draft: { scope: guestScope, revision: save.revision } }, alias);
    expect(await service.receipt(id, undefined, token)).toEqual({ submitted: true });
    expect(await service.receipt(id, undefined, alias)).toEqual({ submitted: true });
    expect(await service.receipt(id, undefined, second)).toEqual({ submitted: false });
    expect(await service.receipt(id, member.id)).toEqual({ submitted: false });
    await expect(service.receipt(id)).rejects.toMatchObject({ status: 403 });
    await expect(service.submitPublicResponse(id, { answers }, token)).rejects.toMatchObject({ status: 409 });
    expect(await service.fillDraft(id, guestSave, undefined, token)).toMatchObject({ submitted: true });
    expect(await drafts.run(guest, 'public:' + token, guestSave)).toMatchObject({ submitted: true });
    expect(await service.unfinished(offline, undefined, token)).toEqual([]);
    expect(await service.unfinished(transferred, undefined, second)).toEqual([]);
    expect((await pg.query('SELECT * FROM survey_responses')).rows).toHaveLength(1);
    expect((await pg.query('SELECT * FROM fill_drafts WHERE payload IS NOT NULL')).rows).toHaveLength(0);
    await pg.exec("UPDATE fill_drafts SET expires_at=now()-interval '1 minute'");
    await drafts.expire();
    expect((await pg.query('SELECT * FROM fill_drafts')).rows).toHaveLength(0);
  } finally {
    await pg.close();
    vi.unstubAllEnvs();
  }
}, 90000);

it('isolates concurrent draft versions, shared devices and the last quota slot', async () => {
  vi.stubEnv('USE_PG_MEM', 'true');
  const pg = new PGlite();
  try {
    await pg.exec(FULL_SCHEMA_DDL + FILL_DRAFTS_DDL + WORK_QUEUE_DDL);
    const db = drizzle(pg, { schema }) as unknown as AppDb;
    const [owner, ...users] = await db
      .insert(schema.users)
      .values(
        Array.from({ length: 10 }, (_, i) => ({
          role: i ? ('respondent' as const) : ('surveyor' as const),
          email: i + '@example.invalid',
          displayName: 'batch',
        })),
      )
      .returning();
    const [{ id }] = await db
      .insert(schema.surveys)
      .values({
        title: '同時交卷',
        surveyorId: owner.id,
        status: 'published',
        targetCount: 10,
        rewardPoints: 10,
        autoCloseAfterN: 5,
      })
      .returning();
    const [q] = await db
      .insert(schema.surveyQuestions)
      .values({
        surveyId: id,
        title: '評分',
        type: 'rating',
        sortOrder: 0,
        isRequired: true,
      })
      .returning();
    const crypto = new CryptoService();
    const service = new ResponsesService(
      db,
      { evaluate: () => ({ score: 0, flags: [] }) } as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      crypto,
      undefined,
      new WorkQueue(db),
      new FillDraftStore(db, crypto),
    );
    vi.spyOn(service, 'drainAudits').mockResolvedValue(undefined);
    const revisions = await Promise.all(
      users.slice(0, 3).map(async (u) => {
        const scope = (await service.getPublicSurvey(id, u.id)).recoveryId!;
        const revision = randomUUID();
        await service.fillDraft(
          id,
          {
            op: 'save',
            scope,
            revision,
            base: null,
            snapshot: { startedAt: new Date().toISOString(), answers: { [q.id]: 5 } },
          },
          u.id,
        );
        return { scope, revision };
      }),
    );
    const send = (i: number, draft?: (typeof revisions)[number], fingerprintId = 'device' + i) =>
      service.submitResponse(id, users[i].id, {
        answers: [{ questionId: q.id, ratingValue: 1 + (i % 5) }],
        draft,
        fingerprintId,
      });
    const bulk = vi.spyOn(FillDraftStore.prototype, 'finishMembers');
    await Promise.all([send(0, revisions[0]), send(1, revisions[1])]);
    expect(bulk.mock.calls.some(([, , batch]) => batch.length === 2)).toBe(true);
    const mixed = await Promise.allSettled([send(2, { ...revisions[2], revision: randomUUID() }), send(3)]);
    expect(mixed[0]).toMatchObject({ status: 'rejected', reason: { status: 412 } });
    expect(mixed[1].status).toBe('fulfilled');
    expect((await pg.query('SELECT revision FROM fill_drafts')).rows).toEqual([
      { revision: revisions[2].revision },
    ]);
    const shared = await Promise.all([send(4, undefined, 'device0'), send(5)]);
    expect(shared.map((r) => r.flagged)).toEqual([true, false]);
    const final = await Promise.allSettled([send(6), send(7), send(8)]);
    expect(final.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect((await pg.query('SELECT completed_count FROM surveys')).rows).toEqual([{ completed_count: 5 }]);
    for (const table of ['survey_responses', 'response_answers', 'recovery_jobs'])
      expect((await pg.query('SELECT * FROM ' + table)).rows).toHaveLength(6);
  } finally {
    await pg.close();
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  }
}, 90000);

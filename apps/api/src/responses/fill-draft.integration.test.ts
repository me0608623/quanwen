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
    const next = { ...save, revision: randomUUID() };
    await expect(service.fillDraft(id, next, member.id)).rejects.toMatchObject({ status: 412 });
    await service.fillDraft(id, { ...next, base: save.revision, snapshot: null }, member.id);
    expect(await service.fillDraft(id, read, member.id)).toMatchObject({ snapshot: null, revision: next.revision });
    const token = randomUUID();
    const second = randomUUID();
    const guest = await service.getPublicSurvey(id, undefined, token);
    const guestScope = guest.recoveryId!;
    const destScope = (await service.getPublicSurvey(id, undefined, second)).recoveryId!;
    const guestSave = { ...save, scope: guestScope };
    await service.fillDraft(id, guestSave, undefined, token);
    const issue = { op: 'issue' as const, revision: save.revision, scope: guestScope };
    const expired = await service.fillDraft(id, issue, undefined, token);
    await pg.exec("UPDATE fill_drafts SET code_until=now()-interval '1 minute' WHERE code_hash IS NOT NULL");
    await expect(service.fillDraft(id, { op: 'redeem', code: expired.code!, scope: destScope }, undefined, second))
      .rejects.toMatchObject({ status: 400 });
    const { code } = await service.fillDraft(id, issue, undefined, token);
    expect(code).toHaveLength(20);
    expect(JSON.stringify((await pg.query('SELECT * FROM fill_drafts')).rows)).not.toContain(code);
    const redeem = { op: 'redeem' as const, code: code!, scope: destScope };
    const { token: alias } = await service.fillDraft(id, redeem, undefined, second);
    expect(alias).not.toContain(token);
    expect(alias!.length).toBeLessThan(256);
    await expect(service.fillDraft(id, redeem, undefined, second)).rejects.toMatchObject({ status: 400 });
    expect(() => drafts.guest(randomUUID(), alias!)).toThrow();
    expect(await service.fillDraft(id, { ...read, scope: guestScope }, undefined, alias)).toMatchObject({ snapshot: snap });
    const answers = [{ questionId: q.id, textAnswer: '建議' }];
    await expect(service.submitPublicResponse(id, { answers, draft: { scope: guestScope, revision: null } }, alias))
      .rejects.toMatchObject({ status: 412 });
    await service.submitPublicResponse(id, { answers, draft: { scope: guestScope, revision: save.revision } }, alias);
    await expect(service.submitPublicResponse(id, { answers }, token)).rejects.toMatchObject({ status: 409 });
    expect(await service.fillDraft(id, guestSave, undefined, token)).toMatchObject({ submitted: true });
    expect(await drafts.run(guest, 'public:' + token, guestSave)).toMatchObject({ submitted: true });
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

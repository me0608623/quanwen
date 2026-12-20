import { randomUUID } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { expect, it, vi } from 'vitest';
import { CryptoService } from '../common/crypto.service';
import type { AppDb } from '../db';
import * as schema from '../db/schema';
import { FILL_DRAFTS_DDL } from '../db/fill-drafts';
import { FULL_SCHEMA_DDL } from '../test-helpers/pglite-ddl';
import { FillDraftStore } from './fill-draft.store';
import { DraftReminders, ReminderInput } from './draft-reminders';
import { recoveryScope } from './unfinished';

const once = { enabled: true, leadMinutes: 120, repeatMinutes: 0 };
it('accepts only supported intervals strictly shorter than the reminder window', () => {
  for (const patch of [{ repeatMinutes: 120 }, { repeatMinutes: 1 }, { leadMinutes: 1440 },
    { enabled: 'false' }, { userId: randomUUID() }]) {
    expect(ReminderInput.safeParse({ ...once, ...patch }).success).toBe(false);
  }
  expect(ReminderInput.safeParse({ ...once, repeatMinutes: 60 }).success).toBe(true);
});

it('delivers one durable in-app notice per deadline and honours read, mute, retry and closure', async () => {
  vi.stubEnv('USE_PG_MEM', 'true');
  const pg = new PGlite();
  try {
    await pg.exec(FULL_SCHEMA_DDL + FILL_DRAFTS_DDL);
    const db = drizzle(pg, { schema }) as unknown as AppDb;
    const [author, user] = await db.insert(schema.users).values(
      (['surveyor', 'respondent'] as const).map(role => ({ role, displayName: role, email: role + '@test.local' }))).returning();
    const [survey] = await db.insert(schema.surveys).values({
      title: '草稿通知測試', surveyorId: author.id, status: 'published', rewardPoints: 0, targetCount: 10,
    }).returning();
    const [q] = await db.insert(schema.surveyQuestions).values({
      surveyId: survey.id, type: 'text', title: '問題', sortOrder: 0, isRequired: true,
    }).returning();
    const crypto = new CryptoService();
    const store = new FillDraftStore(db, crypto);
    const service = new DraftReminders(db, crypto);
    const scope = recoveryScope(survey, user.id, [q], []);
    const form = { ...survey, recoveryId: scope, alreadySubmitted: false, questions: [q] };
    const snapshot = { startedAt: new Date().toISOString(), answers: { [q.id]: '保密資料' }, progress: { answered: 1, total: 1 } };
    const save = { op: 'save' as const, base: null, revision: randomUUID(), scope, snapshot };
    const inbox = () => db.select().from(schema.notifications);
    await store.run(form, user.id, save);
    expect(await service.read(user.id)).toEqual(once);
    await service.tick();
    expect(await inbox()).toEqual([]);
    await pg.exec("UPDATE surveys SET auto_close_at=now()+interval '50 minutes'");
    await Promise.all([service.tick(), service.tick()]);
    const notices = await inbox();
    expect(notices).toHaveLength(1);
    expect(notices[0]).toMatchObject({ userId: user.id, isRead: false,
      metadata: { kind: 'draft_expiry', surveyId: survey.id } });
    expect(notices[0].title).toContain('截止');
    expect(JSON.stringify(notices)).not.toContain('保密資料');
    expect((await db.select().from(schema.pendingNotifications))).toHaveLength(0);
    await pg.exec('UPDATE notifications SET is_read=true');
    await pg.exec(FILL_DRAFTS_DDL);
    const restarted = new DraftReminders(db, crypto);
    await restarted.tick();
    await restarted.save(user.id, once);
    const updated = { ...save, base: save.revision, revision: randomUUID() };
    await store.run(form, user.id, updated);
    await restarted.tick();
    expect(await inbox()).toMatchObject([{ id: notices[0].id, isRead: true }]);
    const repeating = { ...once, repeatMinutes: 30 };
    await service.save(user.id, repeating);
    expect(await service.read(author.id)).toEqual(once);
    expect(await service.read(user.id)).toEqual(repeating);
    expect((await inbox())[0].isRead).toBe(true);
    await pg.exec("UPDATE fill_drafts SET reminded_at=now()-interval '40 minutes'");
    await Promise.all([service.tick(), restarted.tick()]);
    expect(await inbox()).toMatchObject([{ id: notices[0].id, isRead: false }]);
    await service.save(user.id, { ...once, enabled: false });
    await service.tick();
    expect(await inbox()).toEqual([]);
    await service.save(user.id, once);
    expect(await inbox()).toEqual([]);
    await pg.exec("UPDATE surveys SET auto_close_at=NULL; UPDATE fill_drafts SET expires_at=now()+interval '20 minutes'");
    await service.save(user.id, { ...once, leadMinutes: 15 });
    expect(await inbox()).toEqual([]);
    await service.save(user.id, once);
    expect((await inbox())[0].title).toContain('到期');
    await pg.exec("UPDATE surveys SET title='已換版本'");
    await service.tick();
    expect(await inbox()).toEqual([]);
    await pg.exec("UPDATE surveys SET title='草稿通知測試',completed_count=target_count; UPDATE fill_drafts SET expires_at=now()+interval '15 minutes'");
    await service.tick();
    expect(await inbox()).toEqual([]);
    await pg.exec("UPDATE surveys SET completed_count=0");
    await service.tick();
    expect(await inbox()).toHaveLength(1);
    const fresh = { ...save, base: updated.revision, revision: randomUUID() };
    await store.run(form, user.id, fresh);
    expect(await inbox()).toEqual([]);
    await pg.exec("UPDATE fill_drafts SET expires_at=now()+interval '1 hour'");
    await service.tick();
    expect(await inbox()).toHaveLength(1);
    await db.transaction(tx => store.finish(tx, survey.id, user.id, { scope, revision: fresh.revision }));
    await service.tick();
    expect(await inbox()).toEqual([]);
  } finally {
    await pg.close();
    vi.unstubAllEnvs();
  }
}, 90000);

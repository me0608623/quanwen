import { randomBytes, randomUUID } from 'node:crypto';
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

import * as push from 'web-push';
import { DraftDelivery, pushFailure } from './draft-delivery';

vi.mock('web-push', async original => ({ ...(await original<{ default: typeof push }>()).default, sendNotification: vi.fn() }));

const once = { enabled: true, leadMinutes: 120, repeatMinutes: 0 };

const origin = 'http://127.0.0.5:3868';
const subscription = {
  endpoint: 'https://fcm.googleapis.com/fcm/send/qw-test',
  keys: { auth: randomBytes(16).toString('base64url'), p256dh: push.generateVAPIDKeys().publicKey },
};
const channels = { inApp: false, email: true, push: true };
const both = { ...once, channels, subscription };

it('restricts endpoints, keys, recipients and delivery channels', () => {
  expect(ReminderInput.safeParse(both).success).toBe(true);
  for (const endpoint of ['https://localhost/a', 'https://fcm.googleapis.com.evil.test/a',
    'http://fcm.googleapis.com/a', 'https://fcm.googleapis.com:9999/send']) {
    expect(ReminderInput.safeParse({ ...both, subscription: { ...subscription, endpoint } }).success).toBe(false);
  }
  for (const patch of [{ subscription: { ...subscription, keys: {} } }, { email: 'other@example.org' },
    { subscription: undefined, channels: { inApp: false, email: false, push: false } }]) {
    expect(ReminderInput.safeParse({ ...both, ...patch }).success).toBe(false);
  }
});

it('deduplicates across workers and restarts, honours consent and removes dead endpoints', async () => {
  const mail = vi.fn().mockRejectedValueOnce(new Error('timeout')).mockResolvedValue({ status: 200 });
  vi.stubGlobal('fetch', mail);
  const notify = vi.mocked(push.sendNotification).mockResolvedValue({ statusCode: 201, headers: {}, body: '' });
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
    const worker = new DraftDelivery(db, crypto);
    const service = new DraftReminders(db, crypto, worker);
    const scope = recoveryScope(survey, user.id, [q], []);
    const form = { ...survey, recoveryId: scope, alreadySubmitted: false, questions: [q] };
    const snapshot = { startedAt: new Date().toISOString(), answers: { [q.id]: '保密資料' }, progress: { answered: 1, total: 1 } };
    const save = { op: 'save' as const, base: null, revision: randomUUID(), scope, snapshot };
    const inbox = () => db.select().from(schema.notifications);
    await store.run(form, user.id, save);
    expect(await service.read(user.id)).toMatchObject({ emailStatus: 'unverified' });
    await expect(service.save(user.id, both, origin)).rejects.toThrow();
    vi.stubEnv('QW_REMINDER_RESEND_KEY', '');
    await pg.exec('UPDATE users SET email_verified=true');
    expect(await service.read(user.id)).toMatchObject({ emailStatus: 'unconfigured' });
    vi.stubEnv('QW_REMINDER_RESEND_KEY', 'fixture');
    vi.stubEnv('QW_REMINDER_FROM', 'fixture@example.test');
    await expect(service.save(user.id, both, 'https://other.example')).rejects.toThrow();
    const settings = await service.save(user.id, both, origin);
    expect(settings).toMatchObject({ channels, emailStatus: 'ready' });
    expect(JSON.stringify(settings)).not.toContain(subscription.endpoint);
    await worker.tick();
    expect(mail).not.toHaveBeenCalled();
    await pg.exec("UPDATE surveys SET auto_close_at=now()+interval '20 minutes'");
    const restarted = new DraftDelivery(db, crypto);
    expect(await worker.publicKey()).toEqual(await restarted.publicKey());
    await Promise.all([worker.tick(), restarted.tick(), service.tick()]);
    expect(await inbox()).toHaveLength(0);
    expect(mail).toHaveBeenCalledTimes(1);
    expect(notify).toHaveBeenCalledTimes(1);
    const payload = mail.mock.calls[0][1].body + notify.mock.calls[0][1];
    expect(payload).toContain(origin + '/unfinished');
    expect(payload).not.toMatch(/保密資料|草稿通知測試/);
    await pg.exec("UPDATE draft_delivery_receipts SET retry_at=now() WHERE state='retry'");
    await restarted.tick();
    await restarted.tick();
    expect(mail).toHaveBeenCalledTimes(2);
    expect(mail.mock.calls[0][1].headers['Idempotency-Key']).toBe(mail.mock.calls[1][1].headers['Idempotency-Key']);
    expect(notify).toHaveBeenCalledTimes(1);
    const repeating = { ...once, channels, repeatMinutes: 15 };
    await service.save(user.id, repeating, origin);
    await pg.exec("UPDATE draft_delivery_receipts SET attempted_at=now()-interval '16 minutes'; UPDATE users SET email_opt_out=true");
    notify.mockRejectedValueOnce({ statusCode: 410 });
    await worker.tick();
    expect(notify).toHaveBeenCalledTimes(2);
    expect(mail).toHaveBeenCalledTimes(2);
    expect(await service.read(user.id)).toMatchObject({ channels: { push: false }, emailStatus: 'optedOut' });
    await pg.exec("UPDATE users SET email_opt_out=false,email='changed@example.test' WHERE role='respondent'");
    await worker.tick();
    expect(mail).toHaveBeenCalledTimes(2);
    await service.save(user.id, { ...both, enabled: false }, origin);
    await worker.tick();
    expect(mail).toHaveBeenCalledTimes(2);
    const token = randomUUID();
    await expect(worker.guest(token, both)).rejects.toThrow();
    const guest = { ...both, channels: { ...channels, email: false } };
    await worker.guest(token, guest);
    expect(await service.read(user.id)).toMatchObject({ channels: { push: false } });
    const subject = 'public:' + token;
    const id = recoveryScope(survey, subject, [q], []);
    await store.run({ ...form, recoveryId: id }, subject, { ...save, revision: randomUUID(), scope: id });
    notify.mockRejectedValueOnce(new Error('ambiguous timeout'));
    await Promise.all([worker.tick(), restarted.tick()]);
    await worker.tick();
    expect(notify).toHaveBeenCalledTimes(3);
    const devices = (await pg.query('SELECT * FROM draft_push_devices')).rows;
    expect(JSON.stringify(devices)).not.toContain(token);
    expect(JSON.stringify(devices)).not.toContain(subscription.endpoint);
    await worker.guest(token, { ...once, channels: { email: false, push: false, inApp: true } });
    expect(await worker.guest(token)).toEqual({ device: null });
    // While one service is busy, an opt-out must cancel any following delivery.
    await pg.exec("UPDATE surveys SET auto_close_at=now()+interval '10 minutes'");
    await service.save(user.id, both, origin);
    mail.mockImplementationOnce(async () => {
      await service.save(user.id, { ...once, enabled: false, channels: { inApp: true, email: false, push: false } }, origin);
      return { status: 202 };
    });
    await restarted.tick();
    expect(mail).toHaveBeenCalledTimes(3);
    expect(notify).toHaveBeenCalledTimes(3);
    await pg.exec("UPDATE surveys SET auto_close_at=now()-interval '1 minute'");
    await service.save(user.id, both, origin);
    await worker.tick();
    expect(notify).toHaveBeenCalledTimes(3);
    expect(mail).toHaveBeenCalledTimes(3);
    const combined = ReminderInput.parse({ ...guest, channels: { inApp: true, email: false, push: true } });
    const device = (await worker.guest(token, combined)).device!;
    expect((await worker.guest(token, { ...combined, subscription: undefined, repeatMinutes: 30 })).device).toBe(device);
    expect((await pg.query('SELECT * FROM draft_push_devices')).rows).toHaveLength(1);
    await expect(worker.testPush(user.id, device)).rejects.toThrow();
    await expect(worker.testPush(subject, '0'.repeat(64))).rejects.toThrow();
    const checks = await Promise.all([worker.testPush(subject, device), restarted.testPush(subject, device)]);
    expect(checks.filter(x => x.sent)).toHaveLength(1);
    expect(notify).toHaveBeenCalledTimes(4);
    const { testId } = JSON.parse(String(notify.mock.calls[3][1]));
    expect(testId).toBeTruthy();
    expect(notify.mock.calls[3][2]?.topic).toMatch(/^[a-f0-9]{32}$/);
    expect(notify.mock.calls[3][2]?.urgency).toBe('high');
    await worker.displayed(randomUUID());
    expect(await worker.guest(token)).toMatchObject({ test: { accepted: true, displayed: false } });
    await worker.displayed(testId);
    await restarted.displayed(testId);
    expect(await worker.guest(token)).toMatchObject({ test: { accepted: true, displayed: true } });
    expect(JSON.stringify(await worker.guest(token))).not.toContain(testId);
    await worker.guest(token, { ...guest, enabled: false });
    await expect(worker.testPush(subject, device)).rejects.toThrow();
    await worker.guest(token, guest);
    expect((await worker.testPush(subject, device)).sent).toBe(false);
    await pg.exec("UPDATE draft_push_tests SET requested_at=now()-interval '6 minutes'");
    notify.mockRejectedValueOnce({ statusCode: 410 });
    expect((await worker.testPush(subject, device)).test?.accepted).toBe(false);
    expect(await worker.guest(token)).toEqual({ device: null });
  } finally {
    await pg.close();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  }
}, 60000);

it('records only known provider status and error names without raw push payloads', () => {
  expect(pushFailure({ statusCode: 403, body: '{"reason":"BadJwtToken","detail":"secret"}' }))
    .toEqual({ status: 403, reason: 'BadJwtToken' });
  expect(pushFailure({ statusCode: 429, body: '{"reason":"secret"}' }))
    .toEqual({ status: 429, reason: 'ProviderError' });
  expect(pushFailure({ code: 'ENOTFOUND', body: 'secret' })).toEqual({ status: 0, reason: 'ENOTFOUND' });
  expect(pushFailure(new Error('secret'))).toEqual({ status: 0, reason: 'Unconfirmed' });
});

it('preserves a dual-channel subscription on deploy and issues one inbox row and one push per window', async () => {
  vi.stubEnv('USE_PG_MEM', 'true');
  const notify = vi.mocked(push.sendNotification).mockReset().mockResolvedValue({ statusCode: 201, headers: {}, body: '' });
  const pg = new PGlite();
  try {
    await pg.exec(FULL_SCHEMA_DDL + FILL_DRAFTS_DDL);
    const db = drizzle(pg, { schema }) as unknown as AppDb;
    const [author, user] = await db.insert(schema.users).values(
      (['surveyor', 'respondent'] as const).map(role => ({ role, displayName: role, email: role + '@test.local' }))).returning();
    const [survey] = await db.insert(schema.surveys).values({
      title: '草稿測試', surveyorId: author.id, status: 'published', rewardPoints: 0, targetCount: 10,
    }).returning();
    const [question] = await db.insert(schema.surveyQuestions).values({
      surveyId: survey.id, type: 'text', title: '問題', sortOrder: 0, isRequired: true,
    }).returning();
    const crypto = new CryptoService();
    const channels = { inApp: true, email: false, push: true };
    const before = new DraftDelivery(db, crypto);
    const prefs = new DraftReminders(db, crypto, before);
    const initial = await prefs.save(user.id, { ...once, channels, subscription });
    const key = await before.publicKey();
    const scope = recoveryScope(survey, user.id, [question], []);
    await new FillDraftStore(db, crypto).run({ ...survey, alreadySubmitted: false, questions: [question], recoveryId: scope },
      user.id, { op: 'save', base: null, scope, revision: randomUUID(), snapshot: {
        startedAt: new Date().toISOString(), answers: { [question.id]: 'private' }, progress: { answered: 1, total: 1 },
      } });
    await pg.exec("UPDATE fill_drafts SET expires_at=now()+interval '40 minutes'");
    await pg.exec(FILL_DRAFTS_DDL);
    const after = new DraftDelivery(db, new CryptoService());
    const reloaded = new DraftReminders(db, crypto, after);
    expect(await after.publicKey()).toEqual(key);
    expect(initial).toMatchObject({ channels, device: expect.any(String) });
    expect(await reloaded.read(user.id)).toEqual(initial);
    await Promise.all([prefs.tick(), before.tick(), reloaded.tick(), after.tick()]);
    const inbox = () => db.select().from(schema.notifications);
    const notices = await inbox();
    expect(notices).toHaveLength(1);
    expect(notify).toHaveBeenCalledOnce();
    const payload = JSON.parse(String(notify.mock.calls[0][1]));
    expect(payload.deliveryId).toBeTruthy();
    await Promise.all([before.displayed(payload.deliveryId), after.displayed(payload.deliveryId)]);
    const receipts = () => pg.query('SELECT displayed_at FROM draft_delivery_receipts');
    expect((await receipts()).rows).toMatchObject([{ displayed_at: expect.anything() }]);
    await pg.exec('UPDATE notifications SET is_read=true');
    await reloaded.save(user.id, { ...once, channels });
    await Promise.all([reloaded.tick(), before.tick(), after.tick()]);
    expect(await inbox()).toMatchObject([{ id: notices[0].id, isRead: true }]);
    expect(notify).toHaveBeenCalledOnce();
    await pg.exec("UPDATE draft_delivery_receipts SET attempted_at=now()-interval '16 minutes'");
    await reloaded.save(user.id, { ...once, channels, repeatMinutes: 15 });
    await after.tick();
    expect(notify).toHaveBeenCalledTimes(2);
    await before.displayed(payload.deliveryId);
    expect((await receipts()).rows).toEqual([{ displayed_at: null }]);
  } finally {
    await pg.close();
    vi.unstubAllEnvs();
  }
}, 90000);

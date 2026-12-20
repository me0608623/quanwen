import { createHash, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import type { Request, Response } from 'express';
import { expect, it, vi } from 'vitest';
import type { AppDb } from '../db';
import { canSendReminder } from '../responses/reminder-mail';
import { previewWake } from './preview-wake';

it('limits sandbox mail to the explicit account, accepts one wake, and sends only one probe', async () => {
  const mail = vi.fn().mockResolvedValue({ status: 200 });
  vi.stubGlobal('fetch', mail);
  const pg = new PGlite();
  try {
    vi.stubEnv('QW_REMINDER_RESEND_KEY', 'fixture');
    vi.stubEnv('QW_REMINDER_FROM', 'onboarding@resend.dev');
    vi.stubEnv('QW_REMINDER_TEST_TO', '');
    const to = 'test@example.test';
    expect(canSendReminder(to)).toBe(false);
    vi.stubEnv('QW_REMINDER_TEST_TO', to);
    expect(canSendReminder(to)).toBe(true);
    expect(canSendReminder('someone@example.test')).toBe(false);
    const ddl = readFileSync('src/deployment/preview-reminder-clock.sql', 'utf8');
    await pg.exec('CREATE SCHEMA qw_clock; ' + ddl.match(/CREATE TABLE IF NOT EXISTS qw_clock\.[^;]+;/g)!.join('\n'));
    const digest = (value: string) => createHash('sha256').update(value).digest('hex');
    const token = () => digest(randomUUID());
    const issue = async (key: string, delay = 0) => pg.query(
      "INSERT INTO qw_clock.wakes(ticket_hash,net_id,requested_at) VALUES ($1,1,now()-$2::int*interval '1 minute')",
      [digest(key), delay]);
    await pg.query('INSERT INTO qw_clock.mail_checks(target_hash) VALUES ($1)', [digest(to)]);
    const db = drizzle(pg) as unknown as AppDb;
    const first = { tick: vi.fn() }, second = { tick: vi.fn() };
    const handler = previewWake(db, first, second);
    const call = async (ticket: string, method = 'POST', path = '/internal/draft-reminders/run') => {
      const sendStatus = vi.fn(), next = vi.fn();
      await handler({ path, method, get: () => ticket } as unknown as Request,
        { sendStatus, setHeader: vi.fn() } as unknown as Response, next);
      return next.mock.calls.length ? 'next' : sendStatus.mock.calls[0][0];
    };
    const stale = token(), active = token(), retry = token();
    await issue(stale, 5);
    await issue(active);
    await issue(retry);
    expect(await call(active, 'GET')).toBe('next');
    expect(await call(active, 'POST', '/api/v1/users')).toBe('next');
    for (const invalid of ['', token(), stale]) expect(await call(invalid)).toBe(403);
    expect(first.tick).not.toHaveBeenCalled();
    expect(mail).not.toHaveBeenCalled();
    expect((await Promise.all([call(active), call(active)])).sort()).toEqual([204, 403]);
    expect(first.tick).toHaveBeenCalledOnce();
    expect(second.tick).toHaveBeenCalledOnce();
    expect(await call(retry)).toBe(204);
    expect(mail).toHaveBeenCalledOnce();
    expect(JSON.parse(mail.mock.calls[0][1].body)).toMatchObject({ to: [to], from: 'onboarding@resend.dev' });
    expect((await pg.query('SELECT provider_status FROM qw_clock.mail_checks')).rows).toEqual([{ provider_status: 200 }]);
  } finally {
    await pg.close();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  }
}, 60000);

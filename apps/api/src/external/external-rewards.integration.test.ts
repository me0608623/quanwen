import { beforeAll, afterAll, expect, it, vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { sql } from 'drizzle-orm';
import * as schema from '../db/schema';
import type { AppDb } from '../db';
import { PREVIEW_WALLET_DDL } from '../db/preview-wallet';
import { EXTERNAL_DDL } from '../db/preview-external';
import { FULL_SCHEMA_DDL } from '../test-helpers/pglite-ddl';
import { ReconciliationService } from '../wallet/reconciliation.service';
import { Campaigns, createInput, digest } from './campaigns';
import { GoogleSync } from './google-sync';
import { configured, publicForm } from './google-client';

const client = new PGlite();
const db = drizzle(client, { schema }) as unknown as AppDb;
const service = new Campaigns(db);
const forms = new GoogleSync(db, service);
const [owner, a, b] = [randomUUID(), randomUUID(), randomUUID()];
const link = 'https://docs.google.com/forms/d/e/publicId/viewform';
const input = () => ({
  requestId: randomUUID(),
  title: '外部問卷',
  link,
  amount: 10,
  capacity: 2,
  slots: 2,
  mode: 'fixed' as const,
  days: 3,
  google: false,
});
const balance = async (id: string) =>
  (await db.execute(sql`SELECT cash_balance,locked_cash FROM wallets WHERE user_id=${id}`)).rows[0];
beforeAll(async () => {
  await client.exec(FULL_SCHEMA_DDL + PREVIEW_WALLET_DDL + EXTERNAL_DDL + EXTERNAL_DDL);
  await db.insert(schema.users).values(
    [owner, a, b].map((id) => ({
      id,
      email: id + '@test.invalid',
      displayName: '合成',
      role: id === owner ? ('surveyor' as const) : ('respondent' as const),
    })),
  );
  await db.insert(schema.wallets).values({ userId: owner, cashBalance: 200 });
  const [deposit] = await db
    .insert(schema.transactions)
    .values({ userId: owner, amount: 200, type: 'deposit', status: 'success' })
    .returning();
  await db.insert(schema.journalEntries).values([
    { transactionId: deposit.id, accountName: 'wallet_' + owner, creditAmount: 200 },
    { transactionId: deposit.id, accountName: 'escrow_mock', debitAmount: 200 },
  ]);
});
afterAll(async () => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  await client.close();
});
it('rejects unsafe links, invalid budgets, credentials and overdraws', async () => {
  for (const url of [
    'javascript:hello',
    'http://example.org',
    'https://x:y@example.org',
    'https://docs.google.com/forms/d/x/edit',
  ])
    expect(createInput.safeParse({ ...input(), link: url }).success).toBe(false);
  expect(() => publicForm('https://forms.gle/example')).toThrow();
  expect(createInput.safeParse({ ...input(), slots: 3 }).success).toBe(false);
  await expect(service.create(owner, { ...input(), amount: 500 })).rejects.toThrow(/不足/);
  expect(await service.list(owner, true)).toHaveLength(0);
});
it('reserves once and pays once despite parallel requests, aliases, retries and crossed accounts', async () => {
  const d = input(),
    { id } = await service.create(owner, d);
  expect(await service.create(owner, d)).toEqual({ id });
  expect(await balance(owner)).toEqual({ cash_balance: 180, locked_cash: 20 });
  await expect(service.issue(owner, id)).rejects.toThrow();
  const [{ code }, retry] = await Promise.all([service.issue(a, id), service.issue(a, id)]);
  expect(retry.code).toEqual(code);
  const other = await service.issue(b, id);
  expect(other.code).not.toBe(code);
  expect(JSON.stringify(await service.list(owner, true))).not.toContain(code);
  expect(JSON.stringify(await service.list(b, false))).not.toContain(code);
  await expect(service.finish(id, owner)).rejects.toThrow();
  const e = { code, reference: 'ID-001' };
  await expect(service.manual(b, id, e)).rejects.toThrow();
  const both = await Promise.allSettled([service.manual(owner, id, e), service.manual(owner, id, e)]);
  expect(both.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
  await expect(service.manual(owner, id, { ...other, reference: ' id-001 ' })).rejects.toThrow();
  await expect(service.manual(owner, id, { code, reference: 'ID-002' })).rejects.toThrow();
  expect(await balance(a)).toMatchObject({ cash_balance: 10 });
  await db.execute(sql`UPDATE external_campaigns SET deadline=now()-interval '26 hours' WHERE id=${id}`);
  await forms.tick();
  await forms.tick();
  expect(await balance(owner)).toEqual({ cash_balance: 190, locked_cash: 0 });
  expect(await service.list(a, false, id)).toMatchObject([{ paid: 1, verified: 1, refunded: 10 }]);
});
it('draws exactly once from verified tickets and exposes only anonymous proofs', async () => {
  const { id } = await service.create(owner, { ...input(), mode: 'draw', slots: 1 });
  const [first, second] = await Promise.all([service.issue(a, id), service.issue(b, id)]);
  await service.manual(owner, id, { ...first, reference: '1' });
  await expect(service.results(owner, id)).rejects.toThrow();
  await service.manual(owner, id, { ...second, reference: '2' });
  await service.finish(id, owner);
  const res = await service.results(owner, id);
  expect(digest(['qw-pool-v1', id, 10, 1, res.seed].join('|'))).toBe(res.commitment);
  expect(res.tickets.map((t) => t.won)).toEqual([true, false]);
  for (const t of res.tickets) expect(t.score).toBe(digest(res.seed + '|' + t.ticket));
  for (const privateValue of [a, b, first.code, second.code])
    expect(JSON.stringify(res)).not.toContain(privateValue);
  expect(await balance(owner)).toEqual({ cash_balance: 180, locked_cash: 0 });
});
it('binds one-use consent, recovers a failed sync, filters edits and paginates without storing answer content', async () => {
  vi.stubEnv('GOOGLE_FORMS_CLIENT_ID', '');
  expect(configured()).toBe(false);
  vi.stubEnv('GOOGLE_FORMS_CLIENT_ID', 'test');
  vi.stubEnv('GOOGLE_FORMS_CLIENT_SECRET', 'fake');
  vi.stubEnv('PII_ENCRYPTION_KEY', 't'.repeat(64));
  const { id } = await service.create(owner, { ...input(), google: true });
  await expect(service.issue(a, id)).rejects.toThrow();
  const editor = 'https://docs.google.com/forms/d/editId/edit';
  await expect(forms.start(a, id, editor)).rejects.toThrow();
  const start = await forms.start(owner, id, editor);
  const url = new URL(start.url),
    state = url.searchParams.get('state')!;
  expect(url.searchParams.get('code_challenge_method')).toBe('S256');
  expect(url.searchParams.get('scope')).toContain('forms.responses.readonly');
  await expect(forms.complete(a, state, 'code')).rejects.toThrow();
  let fail = true,
    changed = true,
    first = '',
    second = '';
  const stamp = () => new Date().toISOString();
  const row = (responseId: string, value: string, createTime = stamp()) => ({
    responseId,
    createTime,
    lastSubmittedTime: stamp(),
    answers: {
      q: { textAnswers: { answers: [{ value }] } },
      other: { textAnswers: { answers: [{ value: 'PRIVATE ANSWER' }] } },
    },
  });
  const remote = vi.fn(async (target: string) => {
    const addr = new URL(target);
    if (addr.hostname === 'oauth2.googleapis.com')
      return Response.json({ access_token: 'fake-access', refresh_token: 'fake-refresh' });
    if (addr.pathname === '/v1/forms/editId')
      return Response.json({
        responderUri: changed ? link.replace('publicId', 'different') : link,
        items: [
          {
            title: '券問識別碼',
            questionItem: { question: { questionId: 'q', required: true, textQuestion: {} } },
          },
        ],
      });
    if (addr.pathname !== '/v1/forms/editId/responses') throw new Error('unexpected request');
    if (fail) return new Response('', { status: 503 });
    if (addr.searchParams.has('pageToken'))
      return Response.json({ responses: [row('1', second), row('2', second)] });
    return Response.json({
      responses: [row('before', second, '2020-01-01T00:00:00Z'), row('1', first), row('3', first)],
      nextPageToken: 'next',
    });
  });
  vi.stubGlobal('fetch', remote);
  await expect(forms.complete(owner, state, 'code')).rejects.toThrow(/同一份/);
  changed = false;
  const fresh = new URL((await forms.start(owner, id, editor)).url).searchParams.get('state')!;
  await forms.complete(owner, fresh, 'code');
  await expect(forms.complete(owner, fresh, 'code')).rejects.toThrow();
  first = (await service.issue(a, id)).code;
  second = (await service.issue(b, id)).code;
  await expect(service.manual(owner, id, { code: first, reference: '1' })).rejects.toThrow();
  await expect(forms.sync(id, owner)).rejects.toThrow(/同步未完成/);
  expect(await service.list(owner, true, id)).toMatchObject([{ verified: 0 }]);
  fail = false;
  expect(await forms.sync(id, owner)).toEqual({ accepted: 1, closed: false, more: true });
  const rows = await db.execute(sql`SELECT * FROM external_campaigns WHERE id=${id}`);
  for (const privateValue of ['fake-refresh', 'fake-access', 'PRIVATE ANSWER'])
    expect(JSON.stringify(rows.rows)).not.toContain(privateValue);
  await forms.tick();
  await forms.tick();
  expect(await service.list(owner, true, id)).toMatchObject([{ verified: 2, paid: 2, connected: false }]);
  expect(await balance(owner)).toEqual({ cash_balance: 160, locked_cash: 0 });
  const recon = await new ReconciliationService(db, { create: vi.fn() } as never).runDaily(false);
  expect(recon.invariants.filter((i) => !i.pass)).toEqual([]);
});
it('fences a worker after disconnect, survives an expired lease and refuses premature Google refunds', async () => {
  vi.stubEnv('GOOGLE_FORMS_CLIENT_ID', 'test');
  vi.stubEnv('GOOGLE_FORMS_CLIENT_SECRET', 'fake');
  vi.stubEnv('PII_ENCRYPTION_KEY', 's'.repeat(64));
  const { id } = await service.create(owner, { ...input(), google: true });
  const editor = 'https://docs.google.com/forms/d/otherId/edit';
  const connect = async () => {
    const state = new URL((await forms.start(owner, id, editor)).url).searchParams.get('state')!;
    await forms.complete(owner, state, 'code');
  };
  let disconnect = true;
  let code = '';
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      if (url.includes('/token'))
        return Response.json({ access_token: 'test-only', refresh_token: 'refresh' });
      if (!url.includes('/responses'))
        return Response.json({
          responderUri: link,
          items: [
            {
              title: '券問識別碼',
              questionItem: { question: { questionId: 'q', required: true, textQuestion: {} } },
            },
          ],
        });
      if (disconnect) await forms.disconnect(owner, id);
      const stamp = new Date().toISOString();
      return Response.json({
        responses: [
          {
            responseId: 'r',
            createTime: stamp,
            lastSubmittedTime: stamp,
            answers: { q: { textAnswers: { answers: [{ value: code }] } } },
          },
        ],
      });
    }),
  );
  await connect();
  code = (await service.issue(a, id)).code;
  await expect(forms.sync(id, owner)).rejects.toThrow();
  expect(await service.list(owner, true, id)).toMatchObject([{ verified: 0, connected: false }]);
  await db.execute(sql`UPDATE external_campaigns SET deadline=now()-interval '1 second' WHERE id=${id}`);
  await expect(service.finish(id, owner)).rejects.toThrow(/同步/);
  disconnect = false;
  await connect();
  await db.execute(
    sql`UPDATE external_campaigns SET lease=gen_random_uuid(),lease_until=now()-interval '1 second' WHERE id=${id}`,
  );
  await forms.tick();
  expect(await service.list(owner, true, id)).toMatchObject([
    { verified: 0, refunded: 20, connected: false },
  ]);
});

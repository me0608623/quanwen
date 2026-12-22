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
import { StatisticsStore, parseTable } from './statistics-store';
import {
  emptySummary,
  formShape,
  googleColumns,
  prepare,
  tally,
  readValues,
  report,
} from './form-statistics';
import { ExternalInsights, prepareInsights } from './external-insights';
import { GoogleSync } from './google-sync';
import { configured, publicForm } from './google-client';

const client = new PGlite();
const db = drizzle(client, { schema }) as unknown as AppDb;
const service = new Campaigns(db);
const forms = new GoogleSync(db, service);
const statistics = new StatisticsStore(db);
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
  let backfill = false;
  const row = (responseId: string, value: string, createTime = stamp()) => ({
    responseId,
    createTime,
    lastSubmittedTime: stamp(),
    answers: {
      q: { textAnswers: { answers: [{ value }] } },
      other: { textAnswers: { answers: [{ value: 'PRIVATE ANSWER' }] } },
      drink: { textAnswers: { answers: [{ value: responseId === '1' ? '茶' : '水' }] } },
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
          {
            title: '飲品',
            questionItem: {
              question: {
                questionId: 'drink',
                choiceQuestion: { type: 'RADIO', options: [{ value: '茶' }, { value: '水' }] },
              },
            },
          },
          {
            title: '留言',
            questionItem: { question: { questionId: 'other', textQuestion: { paragraph: true } } },
          },
        ],
      });
    if (addr.pathname !== '/v1/forms/editId/responses') throw new Error('unexpected request');
    if (fail) return new Response('', { status: 503 });
    if (backfill)
      return Response.json(
        addr.searchParams.has('pageToken')
          ? { responses: [row('1', first), row('1', second), row('2', second)] }
          : { responses: [row('2', second), row('3', first)], nextPageToken: 'next' },
      );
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
  await expect(statistics.enable(a, id)).rejects.toThrow();
  await expect(statistics.get(a, id)).rejects.toThrow();
  expect((await statistics.get(owner, id)).total).toBe(0);
  await statistics.enable(owner, id);
  await statistics.enable(owner, id);
  backfill = true;
  await forms.tick();
  expect(await service.list(owner, true, id)).toMatchObject([{ verified: 2, connected: true }]);
  expect((await statistics.get(owner, id)).total).toBe(1);
  await forms.tick();
  const summary = await statistics.get(owner, id);
  expect(summary.total).toBe(2);
  expect(summary.questions).toMatchObject([
    {
      title: '飲品',
      answered: 2,
      options: [
        { count: 1, percent: 50 },
        { count: 1, percent: 50 },
      ],
    },
    { title: '留言', answered: 2, options: [] },
  ]);
  expect(JSON.stringify(summary)).not.toContain('PRIVATE ANSWER');
  expect(
    JSON.stringify((await db.execute(sql`SELECT statistics FROM external_campaigns WHERE id=${id}`)).rows),
  ).not.toContain('PRIVATE ANSWER');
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

it('tabulates skipped rows, checkbox grids, ratings and zero-based scales without leaking private data', () => {
  const data = formShape.parse({
    responderUri: link,
    items: [
      { title: '券問識別碼', questionItem: { question: { questionId: 'q', textQuestion: {} } } },
      {
        title: '服務',
        questionGroupItem: {
          questions: [
            { questionId: 's', rowQuestion: { title: '內用' } },
            { questionId: 'f', rowQuestion: { title: '外帶' } },
          ],
          grid: {
            columns: { type: 'CHECKBOX', options: [{ value: '親切' }, { value: '快速' }, { isOther: true }] },
          },
        },
      },
      { title: '推薦', questionItem: { question: { questionId: 'n', scaleQuestion: { high: 10 } } } },
      {
        title: '評價',
        questionItem: { question: { questionId: 'r', ratingQuestion: { ratingScaleLevel: 5 } } },
      },
      {
        title: '聯絡人',
        questionItem: {
          question: { questionId: 'p', choiceQuestion: { type: 'RADIO', options: [{ value: '王小明' }] } },
        },
      },
    ],
  });
  const cols = googleColumns(data, 'q');
  const stats = emptySummary();
  expect(prepare(stats, cols)).toBe(true);
  const v = (...vs: string[]) => ({ textAnswers: { answers: vs.map((value) => ({ value })) } });
  for (const a of [
    { s: v('親切', '親切', '快速'), n: v('0'), r: v('4'), p: v('王小明') },
    { s: v('其他答案'), n: v('10'), r: v('5') },
    { n: v('77'), r: v(' ') },
  ])
    tally(stats, cols, readValues(cols, a));
  expect(report(stats).questions).toMatchObject([
    {
      number: 1,
      title: '服務 · 內用',
      answered: 2,
      missing: 1,
      options: [
        { count: 1, percent: 50 },
        { count: 1, percent: 50 },
        { count: 1, percent: 50 },
      ],
    },
    { answered: 0, missing: 3, options: [{ percent: null }, { percent: null }, { percent: null }] },
    { average: 5, unclassified: 1 },
    { average: 4.5 },
    { kind: 'presence', answered: 1, options: [] },
  ]);
  expect(JSON.stringify(stats)).not.toMatch(/王小明|其他答案|券問識別碼/);
  expect(prepare(stats, cols.reverse())).toBe(false);
  expect(stats.changed).toBe(true);
  expect(prepareInsights(report(stats)).prompt).not.toMatch(
    /王小明|內用|親切|選項|平均|私人|快速|推薦|服務|聯絡/,
  );
});
it('imports only verified manual references once and verifies every AI selection against owner data', async () => {
  const { id } = await service.create(owner, input());
  const first = await service.issue(a, id),
    second = await service.issue(b, id);
  const head = '外部回覆編號\t分數\t茶飲[紅茶|綠茶]';
  const table = head + '\nr1\t0\t紅茶|綠茶\nr2\t3\t紅茶';
  expect(() => parseTable(head + '\nr1\t12\t紅茶')).toThrow();
  expect(() => parseTable(head + '\nr1\t0\tPERSONAL')).toThrow();
  expect(() => parseTable(table + '\nR1\t1\t綠茶')).toThrow();
  await service.manual(owner, id, { code: first.code, reference: 'R1' });
  await expect(statistics.import(a, id, table)).rejects.toThrow();
  expect(await statistics.import(owner, id, table)).toEqual({ added: 1, ignored: 1 });
  await service.manual(owner, id, { code: second.code, reference: 'R2' });
  await expect(statistics.import(owner, id, table.replace('分數', '新分數'))).rejects.toThrow();
  expect(await statistics.import(owner, id, table)).toEqual({ added: 1, ignored: 1 });
  expect(await statistics.import(owner, id, table)).toEqual({ added: 0, ignored: 2 });
  expect((await statistics.get(owner, id)).questions).toMatchObject([
    { average: 1.5 },
    {
      options: [
        { count: 2, percent: 100 },
        { count: 1, percent: 50 },
      ],
    },
  ]);
  const usage = {
    checkQuota: vi.fn().mockResolvedValue({ allowed: true }),
    checkTokenBudget: vi.fn().mockResolvedValue({ allowed: true }),
    incrementUsage: vi.fn(),
    incrementTokenUsage: vi.fn(),
  };
  const jsonChat = vi.fn().mockResolvedValue({ picks: [{ number: 2, action: 'multiple' }] });
  const ai = new ExternalInsights(statistics, { jsonChat } as never, usage as never);
  const request = { model: 'glm-4.7-flash' as const, total: 2 };
  await expect(ai.make(a, id, request)).rejects.toThrow();
  await expect(ai.make(owner, id, { ...request, total: 1 })).rejects.toThrow();
  expect(jsonChat).not.toHaveBeenCalled();
  const answers = await Promise.all([ai.make(owner, id, request), ai.make(owner, id, request)]);
  expect(answers[0]).toMatchObject({
    model: request.model,
    items: [{ evidence: expect.stringContaining('紅茶') }],
  });
  expect(JSON.stringify(jsonChat.mock.calls)).not.toMatch(/茶飲|紅茶|綠茶|R1|R2|分數/);
  jsonChat.mockResolvedValue({ picks: [{ number: 777, action: 'unverified' }] });
  expect(await ai.make(owner, id, request)).toMatchObject({ model: 'local' });
  usage.checkQuota.mockResolvedValue({ allowed: false });
  expect(await ai.make(owner, id, request)).toMatchObject({ model: 'local' });
});

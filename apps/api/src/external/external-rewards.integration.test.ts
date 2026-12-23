import { beforeAll, afterAll, expect, it, vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { sql } from 'drizzle-orm';
import * as schema from '../db/schema';
import type { AppDb } from '../db';
import { PREVIEW_WALLET_DDL } from '../db/preview-wallet';
import { CALIBRATION_METADATA_DDL } from '../db/preview-calibration';
import { ReportQueue } from '../ai/report-queue';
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
import { ZaiError } from '../ai-audit/zai.client';
import { ExternalInsights, prepareInsights } from './external-insights';
import { closeDays, notifyOverdue } from './risk-monitor';
import { Review, maintain } from './review';
import { evidence, segments } from './research-six';
import { parseSheet } from './sheets';
import { responseSignals } from './screen';
import { formLink } from './setup';
import { studyFile } from './study-files';
import { readStudy } from './study';
import { Economy } from './economy';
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
  expect(await service.list(a, false, id)).toMatchObject([{issued:null,rejected:null,audit_result:null}]);
  expect(await service.list(owner,true,id)).toMatchObject([{issued:2,rejected:0,verified:1,paid:1}]);
  expect(await new Review(db).audit(owner,id)).toMatchObject({ok:true,budget:20,amount:10,refund:10,remaining:0});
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
  expect(await new Review(db).audit(owner,id)).toMatchObject({ok:true,prizes:1,amount:10,refund:0,remaining:0});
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
  // Observe the commit boundary explicitly. One scheduler tick can now drain multiple pages.
  expect(await forms.sync(id)).toMatchObject({ more: true, closed: false });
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
  const valid = { number: 2, action: 'multiple' };
  jsonChat.mockResolvedValueOnce({ picks: [valid, valid] });
  const answers = await Promise.all([ai.make(owner, id, request), ai.make(owner, id, request)]);
  expect(jsonChat.mock.calls.map((c) => c[2].model)).toEqual(['glm-4.7-flash', 'glm-4.5-flash']);
  expect(answers[1].reportId).toBe(answers[0].reportId);
  expect((await statistics.history.list(owner, id, 0)).items).toHaveLength(1);
  const charges = async () =>
    Number(
      (
        await client.query<{ n: number }>(
          'SELECT analyze_responses_count AS n FROM daily_usage WHERE user_id=$1',
          [owner],
        )
      ).rows[0].n,
    );
  expect(await charges()).toBe(1);
  await client.exec(
    'ALTER TABLE external_reports ADD CONSTRAINT broken_version CHECK(advice IS NULL) NOT VALID',
  );
  await expect(ai.make(owner, id, { ...request, model: 'glm-4.5-flash' })).rejects.toThrow();
  expect(await charges()).toBe(1);
  await client.exec('ALTER TABLE external_reports DROP CONSTRAINT broken_version');
  expect((await client.query('SELECT id FROM external_reports WHERE advice IS NULL')).rows).toHaveLength(0);
  expect(answers[0]).toMatchObject({
    model: 'glm-4.5-flash',
    items: [{ number: 2, evidence: expect.stringContaining('紅茶') }],
  });
  expect(JSON.stringify(jsonChat.mock.calls)).not.toMatch(/茶飲|紅茶|綠茶|R1|R2|分數/);
  expect(
    await new ExternalInsights(new StatisticsStore(db), { jsonChat } as never, usage as never).make(
      owner,
      id,
      request,
    ),
  ).toMatchObject({ cached: true, reportId: answers[0].reportId });
  expect(jsonChat).toHaveBeenCalledTimes(3);
  await client.query("UPDATE external_reports SET created_at=now()-interval '1 hour' WHERE campaign=$1", [
    id,
  ]);
  jsonChat.mockResolvedValue({ picks: [{ number: 777, action: 'unverified' }] });
  expect(await ai.make(owner, id, request)).toMatchObject({ model: 'local' });
  expect(jsonChat.mock.calls.slice(-2).map((c) => c[2].model)).toEqual(['glm-4.7-flash', 'glm-4.5-flash']);
  expect(await charges()).toBe(1);
  usage.checkQuota.mockResolvedValue({ allowed: false });
  expect(await ai.make(owner, id, request)).toMatchObject({ model: 'local' });
  expect(await charges()).toBe(1);
});

it('sanitizes Google prefill, splits research cohorts and exports validated anonymous data', async () => {
  const sample = link + '?usp=pp_url&entry.123=QWTEST';
  expect(formLink(sample, true)).toEqual({ key: 'entry.123', link });
  expect(() => formLink(link + '?entry.1=email', true)).toThrow();
  expect(() => formLink(sample + '&entry.2=QWTEST', true)).toThrow();
  const { id } = await service.create(owner, { ...input(), link: sample, research: true });
  const t = await service.issue(a, id);
  await service.manual(owner, id, { code: t.code, reference: 'R1' });
  const table = [
    '外部回覆編號\t券問識別碼\t飲品(茶|水)\t店別(甲|乙)\t評分\t意願\t意見{主題}',
    ...Array.from({ length: 40 }, (_, i) =>
      [
        'R' + (i + 1),
        i < 2 ? t.code : '',
        i < 20 ? '茶' : '水',
        i < 15 || (i >= 20 && i < 25) ? '甲' : '乙',
        String(i % 5),
        String((i % 5) * 2 + 1),
        '服務親切 test@example.org',
      ].join('\t'),
    ),
  ].join('\n');
  expect(await statistics.import(owner, id, table)).toEqual({ added: 40, ignored: 0 });
  expect(await statistics.import(owner, id, table)).toEqual({ added: 0, ignored: 40 });
  await expect(readStudy(db, b, id, { scope: 'all' })).rejects.toThrow();
  const sampleAll = await readStudy(db, owner, id, { scope: 'all', x: 1, y: 2, scales: [3, 4] });
  expect(sampleAll.data.analysis.power).toContain('每組至少 64 份');
  expect(sampleAll.data.analysis.quality[0].interval).toContain('35.2');
  expect(sampleAll.data.analysis.quality[2].interval).toContain('平均 2 分');
  expect(sampleAll.data.analysis.profiles[0]).toContain('K-means');
  expect(sampleAll.data.counts).toEqual({ valid: 1, matched: 1, all: 40 });
  expect(sampleAll.data.cross).toMatchObject({
    n: 40,
    matrix: [
      [15, 5],
      [5, 15],
    ],
    chi: { stat: 10, df: 1 },
  });
  expect(sampleAll.data.cross?.chi?.p).toBeCloseTo(0.0015654, 6);
  const spec = {
    scope: 'all' as const,
    x: 1,
    y: 2,
    scales: [3, 4],
    benchmark: { question: 1, shares: [60, 40] },
  };
  const study = await readStudy(db, owner, id, spec);
  expect(study.data.balance).toMatchObject({
    n: 40,
    largest: 10,
    rows: [
      { actual: 50, gap: -10 },
      { actual: 50, gap: 10 },
    ],
  });
  expect(study.data.cross?.chi?.v).toBe(0.5);
  const weighted = { ...spec, benchmark: { ...spec.benchmark, outcome: 2 } };
  const weightedResult = await readStudy(db, owner, id, weighted);
  expect(weightedResult.data.weighting).toMatchObject({
    n: 40,
    effective: 38.462,
    range: [0.8, 1.2],
    values: [
      { raw: 50, weighted: 55 },
      { raw: 50, weighted: 45 },
    ],
  });
  expect(weightedResult.data.cross).toEqual(study.data.cross);
  expect(weightedResult.data.revision).not.toBe(study.data.revision);
  expect((await readStudy(db, owner, id, { ...weighted, scope: 'valid' })).data.weighting).toMatchObject({
    effective: null,
    values: [],
  });
  const reversed = await readStudy(db, owner, id, { ...spec, reverse: [4] });
  expect(reversed.data.reliability.items[0].corrected).toBe(-1);
  expect(reversed.data.reliability.alpha).toBe(-8);
  await expect(readStudy(db, owner, id, { ...spec, reverse: [1] })).rejects.toThrow(/反向計分/);
  await expect(
    readStudy(db, owner, id, { ...spec, benchmark: { ...spec.benchmark, outcome: 1 } }),
  ).rejects.toThrow(/不同/);
  const jsonChat = vi.fn().mockResolvedValue({ picks: [{ number: 2, action: 'method' }] });
  const engine = new ExternalInsights(
    statistics,
    { jsonChat } as never,
    {
      checkQuota: async () => ({ allowed: true }),
      checkTokenBudget: async () => ({ allowed: true }),
      incrementUsage: vi.fn(),
      incrementTokenUsage: vi.fn(),
    } as never,
  );
  const params = {
    scope: 'all' as const,
    total: 40,
    model: 'glm-4.7-flash' as const,
    study: spec,
    revision: study.data.revision,
  };
  await expect(engine.make(owner, id, { ...params, revision: sampleAll.data.revision })).rejects.toThrow();
  const generated = (await engine.make(owner, id, params)) as { reportId: string };
  expect(await engine.make(owner, id, params)).toMatchObject({ reportId: generated.reportId, cached: true });
  expect(jsonChat).toHaveBeenCalledTimes(1);
  const advice = (await engine.verified(owner, id, study.data.revision, generated.reportId))!;
  const afterRestart = new StatisticsStore(db);
  const versions = await afterRestart.history.list(owner, id, 0);
  expect(versions.items[0].reportId).toBe(generated.reportId);
  expect((await afterRestart.history.list(a, id, 0)).items).toEqual([]);
  const snapshot = (
    await client.query<{ snapshot: object }>('SELECT snapshot FROM external_reports WHERE id=$1', [
      generated.reportId,
    ])
  ).rows[0].snapshot;
  expect(snapshot).not.toHaveProperty('rows');
  expect(JSON.stringify(snapshot)).not.toMatch(/test@example|QW[A-F0-9]{24}/);
  await expect(
    afterRestart.history.download(a, id, generated.reportId, 'docx', 'business'),
  ).rejects.toThrow();
  const download = await afterRestart.history.download(owner, id, generated.reportId, 'docx', 'business');
  expect(download.bytes.subarray(0, 2).toString()).toBe('PK');
  expect(advice.items[0].action).toContain('V = 0.5');
  const segmented = { ...spec, purpose: 'segment' as const };
  const data = (await readStudy(db, owner, id, segmented)).data;
  const offline = new ExternalInsights(
    statistics,
    { jsonChat } as never,
    { checkQuota: async () => ({ allowed: false }) } as never,
  );
  const call = { ...params, study: segmented, revision: data.revision };
  const fallback = (await offline.make(owner, id, call)) as { items: { action: string }[] };
  expect(jsonChat).toHaveBeenCalledTimes(1);
  expect(new Set(fallback.items.map((t) => t.action)).size).toBe(fallback.items.length);
  jsonChat.mockResolvedValueOnce({
    picks: [
      { number: 1, action: 'method' },
      { number: 2, action: 'method' },
    ],
  });
  const picks = (await engine.make(owner, id, call)) as { items: { action: string }[] };
  expect(picks.items).toHaveLength(2);
  expect(picks.items[0].action).not.toEqual(picks.items[1].action);
  expect(JSON.stringify(jsonChat.mock.calls)).not.toMatch(/親切|店別|飲品|@example|QW[A-F0-9]{24}/);
  await expect(engine.verified(a, id, study.data.revision, generated.reportId)).rejects.toThrow();
  await expect(engine.verified(owner, id, sampleAll.data.revision, generated.reportId)).rejects.toThrow();
  const word = await studyFile(study, 'docx', 'business', advice);
  expect(word.subarray(0, 2).toString()).toBe('PK');
  expect(sampleAll.data.reliability.alpha).toBeCloseTo(0.889, 3);
  expect(sampleAll.data.questions[4].options.find((o) => o.label === '服務')?.count).toBe(40);
  const linear = await readStudy(db, owner, id, { scope: 'all', x: 3, y: 4 });
  expect(linear.data.cross).toMatchObject({ r: 1, regression: { rSquared: 1, intercept: 1 } });
  expect(linear.data.cross?.regression?.coefficients.find((v) => v.index === 0)?.coefficient).toBe(2);
  expect(JSON.stringify(sampleAll)).not.toContain(t.code);
  const records = (await db.execute(sql`SELECT * FROM external_samples WHERE campaign=${id}`)).rows;
  expect(JSON.stringify(records)).not.toMatch(/example.org|親切|QW[A-F0-9]{24}/);
  for (const [format, header] of [
    ['pdf', '%PDF'],
    ['sav', '$FL'],
    ['xlsx', 'PK'],
  ] as const) {
    const bytes = await studyFile(sampleAll, format);
    expect(bytes.subarray(0, header.length).toString()).toBe(header);
    expect(bytes.includes(t.code)).toBe(false);
    if (format === 'xlsx') {
      const { Workbook } = await import('exceljs');
      const book = new Workbook();
      await book.xlsx.load(bytes as never);
      expect(book.getWorksheet('交叉表')?.getCell('C2').value).toBe(15);
      expect(book.getWorksheet('逐題統計')?.getCell('I2').value).toBe(0.5);
    }
  }
});

it('reserves a flagged slot, forbids self-review, supports appeal and releases exactly one award under concurrent decisions', async () => {
  const review = new Review(db);
  const issuer = { id: owner, role: 'surveyor' },
    authority = { id: randomUUID(), role: 'admin' };
  const { id } = await service.create(owner, { ...input(), amount: 1 });
  const device = randomUUID();
  const x = await service.issue(a, id, device);
  await service.manual(owner, id, { ...x, reference: 'A' });
  const y = await service.issue(b, id, device);
  const initial = (await balance(b)).cash_balance;
  expect(await service.manual(owner, id, { ...y, reference: 'B' })).toMatchObject({
    held: 1,
    accepted: 0,
    closed: false,
  });
  expect((await balance(b)).cash_balance).toBe(initial);
  const [r] = await review.queue(issuer, id);
  expect(r.review_reason).toContain('瀏覽器');
  const ticket = String(r.id);
  await expect(review.queue(issuer)).rejects.toThrow();
  await expect(
    review.decide({ id: b, role: 'admin' }, id, ticket, { approve: true, note: '測試複核' }),
  ).rejects.toThrow();
  await review.decide(issuer, id, ticket, { approve: false, note: '共用裝置待釐清' });
  await expect(review.appeal(a, id, '他人冒用')).rejects.toThrow();
  await review.appeal(b, id, '同一部平板由兩位參與者共用');
  await expect(review.appeal(b, id, '再送一次')).rejects.toThrow();
  await expect(review.decide(issuer, id, ticket, { approve: true, note: '發卷者' })).rejects.toThrow();
  await expect(service.finish(id, owner)).rejects.toThrow();
  await db.insert(schema.users).values({
    id: authority.id,
    email: authority.id + '@test.invalid',
    displayName: '申訴處理',
    role: 'admin',
  });
  await db.execute(sql`UPDATE external_tickets SET review_at=now()-interval '13 hours' WHERE id=${ticket}`);
  expect((await review.queue(authority))[0]).toMatchObject({ id: ticket, overdue: true });
  await Promise.all([notifyOverdue(db), notifyOverdue(db)]);
  expect(
    (
      await client.query("SELECT 1 FROM notifications WHERE user_id=$1 AND title='外部複核超時'", [
        authority.id,
      ])
    ).rows,
  ).toHaveLength(1);
  const runs = await Promise.allSettled(
    [1, 2].map(() => review.decide(authority, id, ticket, { approve: true, note: '合成測試通過' })),
  );
  expect(runs.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
  expect((await balance(b)).cash_balance).toBe(Number(initial) + 1);
  expect(await review.audit(owner, id)).toMatchObject({
    ok: true,
    prizes: 2,
    verified: 2,
    remaining: 0,
    amount: 2,
  });
  await expect(review.audit(b, id)).rejects.toThrow();
  await db.execute(sql`UPDATE external_tickets SET paid_at=NULL WHERE id=${ticket}`);
  expect(await review.audit(owner, id)).toMatchObject({ ok: true, restored: 1 });
  expect(await review.audit(owner, id)).toMatchObject({ ok: true, restored: 0 });
  expect((await balance(b)).cash_balance).toBe(Number(initial) + 1);
  await db.execute(sql`UPDATE external_campaigns SET refunded=1,audited_at=NULL WHERE id=${id}`);
  await maintain(db);
  expect((await service.list(owner, true, id))[0]).toMatchObject({ audit_result: { ok: false } });
  await db.execute(sql`UPDATE external_campaigns SET refunded=0 WHERE id=${id}`);
  expect(await review.audit(owner, id)).toMatchObject({ ok: true });
});
it('flags short high-volume responses and consecutive identical scales without treating blanks as answers', () => {
  const cols = Array.from({ length: 8 }, (_, n) => ({
    kind: 'scale' as const,
    title: '分數',
    key: String(n),
    values: ['1', '2'],
  }));
  const row = {
    code: '',
    reference: '',
    created: new Date(2000).toISOString(),
    answers: Object.fromEntries(cols.map((col) => [col.key, { textAnswers: { answers: [{ value: '1' }] } }])),
  };
  expect(responseSignals(cols, row, new Date(0))).toHaveLength(2);
  expect(responseSignals(cols, { ...row, answers: {} }, new Date(0))).toHaveLength(0);
});

it('keeps Google source, matched and approved counts independent across a retry and a shared browser', async () => {
  vi.stubEnv('GOOGLE_FORMS_CLIENT_ID', 'test');
  vi.stubEnv('GOOGLE_FORMS_CLIENT_SECRET', 'fake');
  vi.stubEnv('PII_ENCRYPTION_KEY', 'r'.repeat(64));
  const { id } = await service.create(owner, {
    ...input(),
    research: true,
    google: true,
    reviewAll: true,
    link: link + '?entry.123=QWTEST',
  });
  const { url } = await forms.start(owner, id, 'https://docs.google.com/forms/d/studyTest/edit');
  const state = new URL(url).searchParams.get('state')!;
  const browser = randomUUID();
  let first = '',
    second = '',
    interrupted = true;
  let recorded = '';
  const item = (responseId: string, code: string) => ({
    responseId,
    createTime: (recorded ||= new Date().toISOString()),
    lastSubmittedTime: recorded,
    answers: {
      q: { textAnswers: { answers: [{ value: code }] } },
      feedback: { textAnswers: { answers: [{ value: '服務親切 PRIVATE ANSWER' }] } },
    },
  });
  vi.stubGlobal('fetch', async (target: string) => {
    const u = new URL(target);
    if (u.hostname === 'oauth2.googleapis.com')
      return Response.json({ access_token: 'fake', refresh_token: 'fake' });
    if (u.pathname === '/v1/forms/studyTest')
      return Response.json({
        responderUri: link,
        items: [
          {
            title: '券問識別碼',
            questionItem: { question: { questionId: 'q', required: true, textQuestion: {} } },
          },
          {
            title: '留言',
            questionItem: { question: { questionId: 'feedback', textQuestion: { paragraph: true } } },
          },
        ],
      });
    if (u.pathname !== '/v1/forms/studyTest/responses') throw new Error('unexpected request');
    if (interrupted) return new Response('', { status: 429 });
    if (u.searchParams.has('pageToken'))
      return Response.json({ responses: [item('1', first), item('2', second)] });
    return Response.json({
      responses: [item('1', first), item('3', first), item('4', '')],
      nextPageToken: 'page 2',
    });
  });
  await forms.complete(owner, state, 'fixture');
  first = (await service.issue(a, id, browser)).code;
  second = (await service.issue(b, id, browser)).code;
  await expect(forms.sync(id, owner)).rejects.toThrow(/限制請求/);
  interrupted = false;
  const queue = new Review(db),
    actor = { id: owner, role: 'surveyor' };
  const study = async () => (await readStudy(db, owner, id, { scope: 'all' })).data;
  expect(await forms.sync(id, owner)).toMatchObject({ accepted: 0, held: 1, more: true });
  expect((await study()).counts).toEqual({ all: 3, matched: 1, valid: 0 });
  expect(await service.health(owner, id)).toMatchObject({
    state: { duplicates: 1, missing: 0 },
    scanned: null,
  });
  expect(await forms.sync(id, owner)).toMatchObject({ accepted: 0, held: 1, more: false });
  expect((await study()).counts).toEqual({ all: 4, matched: 2, valid: 0 });
  const cases = await queue.queue(actor, id);
  expect(cases).toHaveLength(2);
  for (const [i, t] of cases.entries()) {
    expect(t.review_reason).toContain('瀏覽器');
    expect(t.review_reason).toContain('逐筆確認');
    await queue.decide(actor, id, String(t.id), { approve: true, note: '合成測試通過' });
    expect(await queue.audit(owner, id)).toMatchObject({ ok: true, prizes: i + 1, remaining: i ? 0 : 10 });
    expect((await study()).counts).toEqual({ all: 4, matched: 2, valid: i + 1 });
  }
  expect((await study()).questions[0].title).toContain('主題');
  expect(JSON.stringify(await study())).not.toContain('PRIVATE ANSWER');
  await expect(forms.sync(id, owner)).rejects.toThrow();
  expect(await service.list(owner, true, id)).toMatchObject([{ paid: 2, connected: false }]);
});

it('separates Sheets consent, pauses on revocation, replays from the start and never pays an editable source before review', async () => {
  vi.stubEnv('GOOGLE_FORMS_CLIENT_ID', 'test');
  vi.stubEnv('GOOGLE_FORMS_CLIENT_SECRET', 'fake');
  vi.stubEnv('PII_ENCRYPTION_KEY', 'x'.repeat(64));
  const create = () =>
    service.create(owner, {
      ...input(),
      google: true,
      sheet: true,
      research: true,
      link: 'https://www.surveycake.com/s/QA',
      capacity: 1,
      slots: 1,
      amount: 1,
    });
  const { id } = await create();
  const editable = 'https://docs.google.com/spreadsheets/d/test-sheets/edit#gid=12';
  await expect(forms.start(owner, id, 'https://docs.google.com/forms/d/wrong/edit')).rejects.toThrow();
  const authorize = async (id: string) => {
    const start = new URL((await forms.start(owner, id, editable)).url);
    expect(start.searchParams.get('scope')).toBe('https://www.googleapis.com/auth/spreadsheets.readonly');
    await forms.complete(owner, start.searchParams.get('state')!, 'test');
  };
  let active = true,
    stamp = '',
    score = '0',
    hidden = false,
    changed = false,
    code = '';
  vi.stubGlobal('fetch', async (target: string) => {
    const u = new URL(target);
    if (u.hostname === 'oauth2.googleapis.com')
      return active
        ? Response.json({ access_token: 'ok', refresh_token: 'sample' })
        : new Response('', { status: 400 });
    if (u.hostname !== 'sheets.googleapis.com' || !u.pathname.includes('/test-sheets/values'))
      throw Error('unexpected request');
    const rows = [['Timestamp', '姓名', 'response id', '券問代碼', changed ? '評價' : '評分', '飲品(茶|水)']];
    if (u.pathname.endsWith('batchGet')) {
      expect(u.searchParams.getAll('ranges')).toEqual(['券問!A1:BB1', '券問!C2:C', '券問!A2:BB251']);
      return Response.json({
        valueRanges: [
          { values: rows },
          { values: hidden ? [] : [['R-1']] },
          hidden
            ? {}
            : { values: [[(stamp ||= new Date().toISOString()), '不得保存', 'R-1', code, score, '茶']] },
        ],
      });
    }
    return Response.json({ values: rows });
  });
  await authorize(id);
  code = (await service.issue(a, id)).code;
  active = false;
  await expect(forms.sync(id, owner)).rejects.toThrow(/授權已失效/);
  expect(await service.list(owner, true, id)).toMatchObject([{ connected: false }]);
  active = true;
  await authorize(id);
  expect(await forms.sync(id, owner, true)).toMatchObject({ accepted: 0, held: 1 });
  expect(await forms.sync(id, owner, true)).toMatchObject({ accepted: 0 });
  const review = new Review(db),
    actor = { id: owner, role: 'surveyor' };
  const cases = await review.queue(actor, id);
  expect(cases).toHaveLength(1);
  expect(await review.audit(owner, id)).toMatchObject({ prizes: 0, remaining: 1 });
  await expect(service.health(a, id)).rejects.toThrow();
  expect(await service.health(owner, id)).toMatchObject({
    state: { mapping: { positions: [3, 4, 1], ignored: 1 }, altered: 0, missing: 0 },
  });
  score = '5';
  changed = true;
  await forms.sync(id, owner);
  const health = await service.health(owner, id);
  expect(JSON.stringify(health)).not.toContain('不得保存');
  expect(health).toMatchObject({ state: { altered: 1, drift: true, fields: ['Q1 變更'] } });
  const approve = () => review.decide(actor, id, String(cases[0].id), { approve: true, note: '驗收確認' });
  const issue = (await service.conflicts(owner, id, 0)).items[0];
  expect(issue).toMatchObject({ issue_kind: 'altered', source_row: 2 });
  expect((await service.conflicts(a, id, 0)).items).toEqual([]);
  await expect(service.acknowledge(a, id, String(issue.issue))).rejects.toThrow();
  await service.acknowledge(owner, id, String(issue.issue));
  expect((await service.conflicts(owner, id, 0)).items[0].seen_at).toBeTruthy();
  await expect(approve()).rejects.toThrow(/變更/);
  hidden = true;
  changed = false;
  await forms.sync(id, owner);
  expect(await service.health(owner, id)).toMatchObject({ state: { missing: 1 } });
  await expect(service.acknowledge(owner, id, String(issue.issue))).rejects.toThrow();
  expect((await service.conflicts(owner, id, 0)).items[0]).toMatchObject({
    issue_kind: 'missing',
    seen_at: null,
  });
  await expect(approve()).rejects.toThrow(/缺漏/);
  hidden = false;
  score = '0';
  await forms.sync(id, owner, true);
  expect((await service.conflicts(owner, id, 0)).items).toEqual([]);
  await review.decide(actor, id, String(cases[0].id), { approve: true, note: '合成測試已查核' });
  const study = await readStudy(db, owner, id, { scope: 'valid' });
  expect(study.data.changed).toBe(false);
  expect(study.data.counts).toEqual({ all: 1, matched: 1, valid: 1 });
  expect(study.data.questions[0].average).toBe(0);
  expect(await review.audit(owner, id)).toMatchObject({ ok: true, prizes: 1, remaining: 0 });
  const next = await create();
  await authorize(next.id);
  expect((await service.list(owner, true, id))[0].form_id).toBe('test-sheets');
  expect(await forms.sync(next.id, owner)).toMatchObject({ accepted: 0 });
  await service.finish(next.id, owner);
});

it('keeps coin ledgers separate and flags stock drift, broken pools, coupon discrepancies and shared devices without changing payouts', async () => {
  const monitor = new Economy(db);
  await expect(monitor.report('respondent', 7)).rejects.toThrow(/管理員/);
  const item = randomUUID(),
    sid = randomUUID();
  await client.exec(`CREATE TABLE IF NOT EXISTS point_shop_items(id uuid primary key,stock_qty integer,name text default '測試券',active boolean default true);
 CREATE TABLE IF NOT EXISTS point_redemptions(id uuid primary key,item_id uuid,status text,cost_coins integer default 20,created_at timestamptz default now());
 CREATE TABLE IF NOT EXISTS coupon_redemptions(coupon_id uuid primary key,enterprise_id uuid,redeemed_at timestamptz);
 CREATE TABLE IF NOT EXISTS merchant_campaigns(survey_id uuid primary key,enterprise_id uuid);
 CREATE TABLE IF NOT EXISTS lottery_pools(survey_id uuid primary key,amount integer,slots integer,settled_at timestamptz,paid integer,refunded integer);
 INSERT INTO point_shop_items VALUES('${item}',8),(gen_random_uuid(),-1);
 UPDATE external_tickets SET browser_hash='aggregate-only-test' WHERE verified_at IS NOT NULL;`);
  const first = await monitor.report('admin', 7);
  expect(first.daily).toHaveLength(7);
  expect(first.books).toHaveLength(7);
  expect(first.reviews).toMatchObject({ appeals: 1, reversed: 1, linked: 1 });
  expect((first.daily as { issued: number }[])[0].issued).toBeGreaterThanOrEqual(200);
  expect(first.stock).toMatchObject({ count: 1, low: 0 });
  expect(first.risk).toMatchObject({ stock: 0, pools: 0, coupons: 0 });
  expect(JSON.stringify(first)).not.toMatch(/aggregate-only-test|@test.invalid/);
  await client.exec(`INSERT INTO lottery_pools(survey_id,amount,slots) VALUES('${sid}',10,2);
 INSERT INTO user_coupons(user_id,title,code,status) VALUES('${owner}','合成','QW-1234567890ABCDEF1234','used');
 INSERT INTO point_redemptions VALUES(gen_random_uuid(),'${item}','issued');`);
  const prior = await balance(owner);
  const live = await monitor.report('admin', 1);
  expect(live.inventory).toContainEqual({ name: '測試券', stock: 8, volume: 1, coins: 20, pending: 1 });
  expect(live.risk).toMatchObject({
    stock: 1,
    pools: 1,
    coupons: 1,
    shared: 1,
  });
  await client.exec(`UPDATE point_shop_items SET stock_qty=7 WHERE id='${item}'`);
  expect((await monitor.report('admin', 1)).risk).toMatchObject({ stock: 0 });
  expect(await balance(owner)).toEqual(prior);
});

it('holds large fixed grants and lottery eligibility, prevents early, self and replay approvals', async () => {
  const admin = randomUUID();
  await db
    .insert(schema.users)
    .values({ id: admin, email: admin + '@test.invalid', displayName: '獨立複核', role: 'admin' });
  await db.execute(sql`UPDATE wallets SET cash_balance=cash_balance+1500 WHERE user_id=${owner}`);
  const review = new Review(db);
  for (const mode of ['fixed', 'draw'] as const) {
    const { id } = await service.create(owner, { ...input(), capacity: 1, slots: 1, mode, amount: 500 });
    const { code } = await service.issue(a, id);
    const before = Number((await balance(a)).cash_balance);
    expect(await service.manual(owner, id, { code, reference: 'hold' })).toMatchObject({
      accepted: 0,
      held: 1,
    });
    const actor = { id: admin, role: 'admin' };
    const t = (await review.queue(actor)).find((row) => row.campaign === id)!;
    expect(t.platform_review).toBe(true);
    expect((await new Economy(db).report('admin', 1)).guarded).toMatchObject({ reserved: 500, ready: 0 });
    const approve = (member = admin) =>
      review.decide({ ...actor, id: member }, id, String(t.id), { approve: true, note: '人工複核通過' });
    await expect(approve(owner)).rejects.toThrow(/獨立複核/);
    await expect(approve(a)).rejects.toThrow();
    await expect(approve()).rejects.toThrow(/等待期/);
    expect(Number((await balance(a)).cash_balance)).toBe(before);
    await db.execute(
      sql`UPDATE external_tickets SET approve_after=now()-interval '1 second' WHERE campaign=${id}`,
    );
    expect(
      (await Promise.allSettled([approve(), approve()])).filter((x) => x.status === 'fulfilled'),
    ).toHaveLength(1);
    expect(Number((await balance(a)).cash_balance)).toBe(before + 500);
    expect(await review.audit(owner, id)).toMatchObject({ ok: true, prizes: 1, amount: 500 });
  }
});

it('rejects ambiguous source columns, verifies multiple regression and suppresses tiny groups', () => {
  expect(() => parseSheet({ values: [['回覆編號', 'ID', '券問識別碼', '交卷時間', '量尺']] }, true)).toThrow(
    /唯一/,
  );
  const stats = emptySummary();
  const cols = ['服務與價格滿意度', '一定會推薦嗎', '總分'].map((title, i) => ({
    key: String(i),
    title,
    kind: 'scale' as const,
    values: Array.from({ length: 11 }, (_, j) => String(j)),
  }));
  expect(prepare(stats, cols)).toBe(true);
  const rows = Array.from({ length: 90 }, (_, i) => {
    const x = i % 3,
      y = Math.floor(i / 3) % 3,
      noise = Math.floor(i / 9) % 2;
    const r = [x, y, 1 + x + 2 * y + noise];
    tally(
      stats,
      cols,
      r.map((x) => [String(x)]),
    );
    return r.map((x) => [x]);
  });
  const e = evidence(report(stats), rows, { scope: 'all', purpose: 'predict' });
  expect(e.model[0]).toContain('N = 90');
  expect(e.model.join(' ')).toMatch(/Q1 · B = 1[， ].*Q2 · B = 2/);
  expect(e.cautions).toHaveLength(2);
  expect(
    segments(
      Array.from({ length: 40 }, (_, i) => (i ? [1, 1] : [7, 9])),
      [1, 2],
      2,
    )[0],
  ).toContain('已隱藏');
});

it('restricts synthetic model checks to preview admins, disallows repeats and charges only verified answers', async () => {
  vi.stubEnv('USE_PG_MEM', 'true');
  const admin = { role: 'admin', id: randomUUID() };
  await db
    .insert(schema.users)
    .values({ ...admin, role: 'admin', displayName: '合成', email: admin.id + '@local.test' });
  const jsonChat = vi
    .fn()
    .mockResolvedValueOnce({ picks: [{ number: 1, action: 'choice' }] })
    .mockResolvedValue({ picks: [{ number: 9, action: 'other' }] });
  const check = new ExternalInsights(
    statistics,
    { jsonChat } as never,
    {
      checkQuota: async () => ({ allowed: true }),
      checkTokenBudget: async () => ({ allowed: true }),
    } as never,
  );
  try {
    await expect(check.probe({ id: owner, role: 'surveyor' }, 'glm-4.7-flash')).rejects.toThrow();
    expect(jsonChat).not.toHaveBeenCalled();
    expect(await check.probe(admin, 'glm-4.7-flash')).toMatchObject({ ok: true, verified: 1 });
    await expect(check.probe(admin, 'glm-4.7-flash')).rejects.toThrow(/15 分鐘/);
    expect(await check.probe(admin, 'glm-4.5-flash')).toMatchObject({ ok: false });
    expect(jsonChat).toHaveBeenCalledTimes(2);
    expect(jsonChat.mock.calls[0][2]).toMatchObject({ cache: false, maxRetries: 0, model: 'glm-4.7-flash' });
    expect(
      (
        await client.query('SELECT analyze_responses_count AS n FROM daily_usage WHERE user_id=$1', [
          admin.id,
        ])
      ).rows,
    ).toEqual([{ n: 1 }]);
    await expect(check.probe(admin, 'glm-4.7-flash', true)).rejects.toThrow(/15 分鐘/);
    await client.exec("UPDATE external_probe_limits SET last_run=now()-interval '20 minutes'");
    jsonChat
      .mockRejectedValueOnce(new ZaiError('timeout', 'synthetic delay', 1))
      .mockResolvedValueOnce({ picks: [{ number: 1, action: 'choice' }] });
    expect(await check.probe(admin, 'glm-4.7-flash', true)).toMatchObject({
      model: 'glm-4.5-flash',
      ok: true,
      verified: 1,
      attempts: [
        { model: 'glm-4.7-flash', result: '逾時', ms: expect.any(Number) },
        { model: 'glm-4.5-flash', result: '通過', ms: expect.any(Number) },
      ],
    });
    expect(jsonChat.mock.calls.slice(-2).map((c) => c[2].model)).toEqual(['glm-4.7-flash', 'glm-4.5-flash']);
    expect(
      (
        await client.query('SELECT analyze_responses_count AS n FROM daily_usage WHERE user_id=$1', [
          admin.id,
        ])
      ).rows,
    ).toEqual([{ n: 2 }]);
    await expect(check.probe(admin, 'glm-4.5-flash')).rejects.toThrow(/15 分鐘/);
    await client.exec("UPDATE external_probe_limits SET last_run=now()-interval '20 minutes'");
    // Simulate the two different errors seen on preview, without the shared client cooldown.
    const afterRestart = new ExternalInsights(
      statistics,
      { jsonChat } as never,
      {
        checkQuota: async () => ({ allowed: true }),
        checkTokenBudget: async () => ({ allowed: true }),
      } as never,
    );
    jsonChat
      .mockRejectedValueOnce(new ZaiError('http_4xx', 'private upstream message', 1, 429, '1305'))
      .mockRejectedValueOnce(new ZaiError('timeout', 'private timeout', 1));
    const failed = await afterRestart.probe(admin, 'glm-4.7-flash', true);
    expect(failed).toMatchObject({
      ok: false,
      attempts: [
        { model: 'glm-4.7-flash', result: '限流（HTTP 429）' },
        { model: 'glm-4.5-flash', result: '逾時' },
      ],
    });
    expect(JSON.stringify(failed)).not.toContain('private');
    expect(
      (
        await client.query('SELECT analyze_responses_count AS n FROM daily_usage WHERE user_id=$1', [
          admin.id,
        ])
      ).rows,
    ).toEqual([{ n: 2 }]);
  } finally {
    vi.unstubAllEnvs();
  }
});

it('streams 10,000 Sheets rows, retains a committed cursor, and rechecks identity after edits', async () => {
  vi.stubEnv('GOOGLE_FORMS_CLIENT_ID', 'test');
  vi.stubEnv('GOOGLE_FORMS_CLIENT_SECRET', 'test');
  vi.stubEnv('PII_ENCRYPTION_KEY', 'a'.repeat(64));
  const { id } = await service.create(owner, {
    ...input(),
    google: true,
    sheet: true,
    capacity: 2,
    slots: 2,
    amount: 1,
    research: true,
  });
  const header = ['Response ID', 'QuanWen ID', 'Timestamp', '分數'];
  const refs = Array.from({ length: 10000 }, (_, i) => ['row-' + i]);
  const offsets: number[] = [];
  let breakOnce = true;
  let stamp = '',
    ticket = '';
  vi.stubGlobal('fetch', async (url: string) => {
    const u = new URL(url);
    if (u.hostname === 'oauth2.googleapis.com')
      return Response.json({ access_token: 'x', refresh_token: 'y', refresh_token_expires_in: 3600 });
    expect(u.hostname).toBe('sheets.googleapis.com');
    if (!u.pathname.endsWith('batchGet')) return Response.json({ values: [header] });
    const [, ref, block] = u.searchParams.getAll('ranges');
    expect(ref).toBe('券問!A2:A');
    const offset = Number(block.match(/!A(\d+)/)?.[1]) - 2;
    offsets.push(offset);
    if (offset === 250 && breakOnce) {
      breakOnce = false;
      return new Response('', { status: 429 });
    }
    const values = refs
      .slice(offset, offset + 250)
      .map(([s], i) => [s, i === 0 && !offset ? ticket : '', stamp, String(i % 10)]);
    return Response.json({ valueRanges: [{ values: [header] }, { values: refs }, { values }] });
  });
  try {
    const start = new URL(
      (await forms.start(owner, id, 'https://docs.google.com/spreadsheets/d/big-sheet/edit')).url,
    );
    await forms.complete(owner, start.searchParams.get('state')!, 'x');
    ticket = (await service.issue(a, id)).code;
    stamp = new Date().toISOString();
    await Promise.all([forms.warnGrants(), forms.warnGrants()]);
    expect(
      (
        await client.query(
          "SELECT 1 FROM notifications WHERE metadata->>'campaign'=$1 AND title='Google 讀取授權即將到期'",
          [id],
        )
      ).rows,
    ).toHaveLength(1);
    const first = await forms.sync(id, owner);
    expect(first).toMatchObject({ more: true, held: 1 });
    const review = new Review(db),
      actor = { id: owner, role: 'surveyor' };
    const [held] = await review.queue(actor, id);
    const approve = () => review.decide(actor, id, String(held.id), { approve: true, note: '合成測試核准' });
    await expect(approve()).rejects.toThrow(/分頁/);
    await expect(forms.sync(id, owner)).rejects.toThrow(/限制/);
    const restarted = new GoogleSync(db, new Campaigns(db));
    for (let i = 1; i < 40; i++) expect((await restarted.sync(id, owner)).more).toBe(i !== 39);
    expect(offsets.slice(0, 3)).toEqual([0, 250, 250]);
    expect(offsets[offsets.length - 1]).toBe(9750);
    const [result] = await service.list(owner, true, id);
    expect(result.sync_detail).toMatchObject({ pages: 40, rows: 10000, more: false });
    expect(result.grant_expires).toBeTruthy();
    expect((await readStudy(db, owner, id, { scope: 'all' })).data).toMatchObject({
      total: 10000,
      questions: [{ average: 4.5 }],
    });
    await approve();
    expect(await review.audit(owner, id)).toMatchObject({ ok: true, prizes: 1 });
    expect((await restarted.sync(id, owner, true)).more).toBe(true);
    refs[0][0] = 'changed';
    await expect(restarted.sync(id, owner)).rejects.toThrow(/編號順序/);
    refs[0][0] = refs[9999][0];
    await expect(restarted.sync(id, owner)).rejects.toThrow(/重複/);
    refs.push(['overflow']);
    await expect(restarted.sync(id, owner)).rejects.toThrow(/10,000/);
    expect(await review.audit(owner, id)).toMatchObject({ ok: true, prizes: 1 });
    await forms.disconnect(owner, id);
  } finally {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  }
}, 120000);
it.each([100, 1000, 10000])(
  'replays %i manual samples in batches, detects edits and never rewards unmatched rows',
  async (total) => {
    const { id } = await service.create(owner, {
      ...input(),
      amount: 1,
      capacity: 1,
      slots: 1,
      research: true,
    });
    const head = '外部回覆編號\t滿意度';
    const before = await balance(owner);
    for (let start = 0; start < total; start += 500) {
      const n = Math.min(500, total - start);
      const data = [head, ...Array.from({ length: n }, (_, i) => 'r' + (i + start) + '\t' + (i % 10))].join(
        '\n',
      );
      expect(await statistics.import(owner, id, data, true)).toEqual({ added: n, ignored: 0 });
      expect(await statistics.import(owner, id, data, true)).toEqual({ added: 0, ignored: n });
    }
    await expect(statistics.import(owner, id, head + '\nr0\t7\nextra\t5', true)).rejects.toThrow(/已變動/);
    if (total === 10000)
      await expect(statistics.import(owner, id, head + '\nextra\t5', true)).rejects.toThrow(/10,000/);
    expect((await readStudy(db, owner, id, { scope: 'all' })).data).toMatchObject({
      total,
      questions: [{ average: 4.5 }],
    });
    expect(await service.list(owner, true, id)).toMatchObject([
      { source_count: total, issued: 0, verified: 0, paid: 0 },
    ]);
    expect(await balance(owner)).toEqual(before);
    expect(await new Review(db).audit(owner, id)).toMatchObject({ ok: true, amount: 0, remaining: 1 });
    if (total === 100) {
      vi.stubEnv('USE_PG_MEM', 'true');
      try {
        await client.exec(CALIBRATION_METADATA_DDL);
        const data = { scope: 'all' as const, total, model: 'glm-4.7-flash' as const };
        const submit = () => new ReportQueue(db).submit(owner, 'external', id, data);
        const [one, two] = await Promise.all([submit(), submit()]);
        expect(two).toEqual(one);
        const next = new ReportQueue(db);
        const ai = new ExternalInsights(
          statistics,
          {} as never,
          { checkQuota: async () => ({ allowed: false }) } as never,
        );
        next.register('external', (job, commit) => ai.make(job.owner, job.subject, data, commit));
        await next.tick();
        expect(await next.status(owner, { id: one.job })).toMatchObject({
          state: 'done',
          attempt: 1,
          local: true,
          result: { model: 'local', total },
        });
        await expect(next.status(a, { id: one.job })).rejects.toThrow();
        expect(
          (await client.query('SELECT 1 FROM external_reports WHERE campaign=$1', [id])).rows,
        ).toHaveLength(1);
        expect(await submit()).toEqual(one);
        expect(await next.tick()).toBe(false);
      } finally {
        vi.unstubAllEnvs();
      }
    }
  },
  120000,
);
it('freezes one close per Taipei day, catches late entries, missing journals and cancelling errors, without changing balances', async () => {
  const econ = new Economy(db);
  const prior = await balance(owner);
  await client.exec('DELETE FROM external_day_books');
  const when = "((now() AT TIME ZONE 'Asia/Taipei')::date-1)::timestamp AT TIME ZONE 'Asia/Taipei'";
  const ids = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
  for (const [n, id] of ids.entries()) {
    await client.exec(
      `INSERT INTO transactions(id,user_id,amount,type,status,created_at,completed_at) VALUES('${id}','${owner}',50,'deposit','success',${when},${when})`,
    );
    if (n < 3)
      await client.exec(`INSERT INTO journal_entries(transaction_id,account_name,debit_amount,credit_amount,created_at)
    VALUES('${id}','escrow_mock',50,0,${when}),('${id}','wallet_${owner}',0,${[50, 49, 51][n]},${when})`);
  }
  await Promise.all([closeDays(db), closeDays(db)]);
  expect((await client.query('SELECT day FROM external_day_books')).rows).toHaveLength(90);
  const first = await econ.report('admin', 1);
  expect(first.books).toMatchObject([
    { entries: 3, broken: 2, absent: 1, supply: 150, expected: 150, debit: 150, credit: 150, changed: false },
  ]);
  await client.exec(
    `UPDATE journal_entries SET credit_amount=50 WHERE transaction_id IN ('${ids[1]}','${ids[2]}') AND credit_amount>0`,
  );
  expect((await econ.report('admin', 1)).books).toMatchObject([{ broken: 0, absent: 1, changed: true }]);
  expect(await balance(owner)).toEqual(prior);
});

it('pairs escrow release, reward and fee across transactions, preserves earlier closes, and flags an orphan payable', async () => {
  const econ = new Economy(db);
  const day = "(now() AT TIME ZONE 'Asia/Taipei')::date-3";
  const stamp = '(' + day + ")::timestamp AT TIME ZONE 'Asia/Taipei'";
  const post = async (left: string, right: string, n: number) => {
    const key = randomUUID();
    await client.exec(`INSERT INTO transactions(id,user_id,amount,type,status,created_at,completed_at) VALUES('${key}','${owner}',${n},'reward_in','success',${stamp},${stamp});
    INSERT INTO journal_entries(transaction_id,account_name,debit_amount,credit_amount,created_at)
     VALUES('${key}','${left}',${n},0,${stamp}),('${key}','${right}',0,${n},${stamp})`);
  };
  await post('survey_escrow', 'reward_payable', 70);
  await post('reward_payable', 'wallet_' + a, 60);
  await post('reward_payable', 'platform_revenue', 10);
  const original = { entries: 3, debit: 140, credit: 140, supply: -10, expected: -10, broken: 3, absent: 0 };
  await client.exec(
    `UPDATE external_day_books SET totals='${JSON.stringify(original)}'::jsonb WHERE day=${day}`,
  );
  const prior = await balance(owner);
  const latest = async () => ((await econ.report('admin', 3)).books as object[])[2];
  expect(await latest()).toMatchObject({
    entries: 3,
    broken: 0,
    clearing: 0,
    expected: -10,
    supply: -10,
    changed: false,
  });
  await post('survey_escrow', 'reward_payable', 20);
  expect(await latest()).toMatchObject({ entries: 4, broken: 0, clearing: 20, changed: true });
  expect((await client.query(`SELECT totals FROM external_day_books WHERE day=${day}`)).rows[0]).toEqual({
    totals: original,
  });
  expect(await balance(owner)).toEqual(prior);
});

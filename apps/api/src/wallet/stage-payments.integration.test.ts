import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { randomUUID, randomBytes, createCipheriv } from 'node:crypto';
import { it, expect, vi, beforeAll, afterAll } from 'vitest';
import { FULL_SCHEMA_DDL } from '../test-helpers/pglite-ddl';
import { PREVIEW_WALLET_DDL } from '../db/preview-wallet';
import { COMMERCE_DDL } from '../db/preview-commerce';
import * as schema from '../db/schema';
import type { AppDb } from '../db';
import { StageGateway, stageMac } from './stage-gateway';
import { StagePayments } from './stage-payments';
import { ReconciliationService } from './reconciliation.service';

const pg = new PGlite(),
  db = drizzle(pg, { schema }) as unknown as AppDb;
const gateway = new StageGateway(),
  pay = new StagePayments(db, gateway);
const key = randomBytes(8).toString('hex'),
  iv = randomBytes(8).toString('hex');
const network = vi.fn();
let owner: string, other: string;
beforeAll(async () => {
  vi.stubGlobal('fetch', network);
  for (const [k, v] of Object.entries({
    QUANWEN_PREVIEW: '1',
    QW_TEST_PROJECT_REF: 'ocjpoevqxedjglxarteh',
    RENDER_SERVICE_ID: 'srv-dcigej4ipgvc7391fb30',
    RENDER_GIT_BRANCH: 'codex/repair-local-surveys',
    QW_STAGE_HASH_KEY: key,
    QW_STAGE_HASH_IV: iv,
  }))
    vi.stubEnv(k, v);
  await pg.exec(FULL_SCHEMA_DDL + PREVIEW_WALLET_DDL + COMMERCE_DDL);
  const users = await db
    .insert(schema.users)
    .values(
      [1, 2].map((i) => ({ displayName: 'qa', email: i + '@example.invalid', role: 'surveyor' as const })),
    )
    .returning();
  owner = users[0].id;
  other = users[1].id;
  await db
    .insert(schema.enterprises)
    .values({
      ownerId: owner,
      name: 'QA',
      registration: 'x',
      registrationKey: 'x',
      website: 'x',
      contact: 'x',
      status: 'approved',
    });
}, 90000);
afterAll(async () => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  await pg.close();
});
const balance = async () => (await db.select().from(schema.wallets))[0];
async function audit() {
  const report = await new ReconciliationService(db, {} as never).runDaily(false);
  expect(report.invariants.filter((i) => !i.pass)).toEqual([]);
}
function info(ref: string, amount = 200) {
  const p = {
    MerchantID: '3002607',
    MerchantTradeNo: ref,
    TradeNo: 'T00001',
    TradeAmt: String(amount),
    PaymentType: 'Credit_CreditCard',
    TradeStatus: '1',
  };
  return { ...p, CheckMacValue: stageMac(p) };
}
function lookup(ref: string, amount = 200) {
  network.mockResolvedValueOnce(new Response(new URLSearchParams(info(ref, amount)).toString()));
}
function card(Status: string, CloseData: unknown = {}) {
  const cipher = createCipheriv('aes-128-cbc', key, iv);
  const data = { RtnMsg: '', RtnValue: { Amount: 200, Status }, CloseData };
  const Data = Buffer.concat([
    cipher.update(encodeURIComponent(JSON.stringify(data))),
    cipher.final(),
  ]).toString('base64');
  network.mockResolvedValueOnce(Response.json({ MerchantID: '3002607', TransCode: 1, Data }));
}
function action(ref: string, ok = true) {
  network.mockResolvedValueOnce(
    new Response(new URLSearchParams({ ...info(ref), RtnCode: ok ? '1' : '0' }).toString()),
  );
}
async function purchase() {
  const o = await pay.start(owner, { amount: 200, requestId: randomUUID() });
  const ref = o.fields.MerchantTradeNo;
  lookup(ref);
  await pay.sync(owner, ref);
  return ref;
}
it('checks ownership, isolates stage, rejects invalid/simulated receipts and checks the provider once for concurrent notifications', async () => {
  const input = { requestId: randomUUID(), amount: 200 };
  await expect(pay.start(other, input)).rejects.toThrow('認證');
  const created = await pay.start(owner, input),
    ref = created.fields.MerchantTradeNo;
  expect(created.url).toMatch(/^https:\/\/payment-stage\.ecpay\.com\.tw\//);
  expect(created.fields.ReturnURL).toMatch(/^https:\/\/quanwen-api-survey-preview/);
  await expect(pay.start(owner, input)).rejects.toThrow('已建立');
  await expect(pay.sync(other, ref)).rejects.toThrow();
  const simulated = { ...info(ref), SimulatePaid: '1' };
  expect(await pay.notify({ ...simulated, CheckMacValue: stageMac(simulated) })).toBe(false);
  expect(await pay.notify({ ...info(ref), CheckMacValue: 'invalid' })).toBe(false);
  expect(await pay.notify(info(ref, 999))).toBe(false);
  expect(network).not.toHaveBeenCalled();
  lookup(ref);
  await Promise.all([pay.notify(info(ref)), pay.notify(info(ref))]);
  expect(network).toHaveBeenCalledTimes(1);
  expect(await balance()).toMatchObject({ cashBalance: 200, lockedCash: 0 });
  card('Authorized', { Status: 'unexpected' });
  await expect(pay.requestRefund(owner, ref)).rejects.toThrow();
  card('To be captured', [{ Status: 'To be captured', Amount: 200, DateTime: '2026/12/21 00:00:00' }]);
  action(ref);
  action(ref);
  expect(await pay.requestRefund(owner, ref)).toEqual({ ok: true });
  expect(network.mock.calls.slice(-2).map(([, x]) => x.body.get('Action'))).toEqual(['E', 'N']);
  await expect(pay.requestRefund(owner, ref)).rejects.toThrow('無法再退款');
  await pay.notify(info(ref));
  expect(await balance()).toMatchObject({ cashBalance: 0, lockedCash: 0 });
  await audit();
});
it('releases a rejected refund and keeps unknown outcomes reserved until read-only recovery', async () => {
  const first = await purchase();
  card('Authorized');
  action(first, false);
  expect(await pay.requestRefund(owner, first)).toEqual({ ok: false });
  expect(await balance()).toMatchObject({ cashBalance: 200, lockedCash: 0 });
  const second = await purchase();
  card('Captured');
  network.mockRejectedValueOnce(new Error('timeout'));
  await expect(pay.requestRefund(owner, second)).rejects.toThrow('勿重複');
  expect(await balance()).toMatchObject({ cashBalance: 200, lockedCash: 200 });
  await audit();
  await pg.exec("UPDATE transactions SET action_at=now()-interval '11 minutes' WHERE status='processing'");
  card('Canceled');
  await Promise.all([pay.tick(), pay.tick()]);
  expect(await balance()).toMatchObject({ cashBalance: 200, lockedCash: 0 });
  expect(
    network.mock.calls.filter(([, x]) => x.body instanceof URLSearchParams && x.body.get('Action') === 'R'),
  ).toHaveLength(1);
  await audit();
});
it('never credits a mismatched query or contacts a real gateway', async () => {
  const created = await pay.start(owner, { amount: 200, requestId: randomUUID() });
  const ref = created.fields.MerchantTradeNo;
  lookup(ref, 400);
  await expect(pay.sync(owner, ref)).rejects.toThrow();
  expect(await balance()).toMatchObject({ cashBalance: 200 });
  expect(network.mock.calls.every(([url]) => new URL(url).hostname.endsWith('-stage.ecpay.com.tw'))).toBe(
    true,
  );
  vi.stubEnv('RENDER_GIT_BRANCH', 'main');
  expect(gateway.ready()).toBe(false);
  await expect(pay.start(owner, { amount: 200, requestId: randomUUID() })).rejects.toThrow();
});

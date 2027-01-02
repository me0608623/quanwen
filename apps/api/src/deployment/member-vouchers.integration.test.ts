import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { randomBytes, randomUUID } from 'node:crypto';
import { it, expect, vi } from 'vitest';
import type { AppDb } from '../db';
import { PREVIEW_WALLET_DDL } from '../db/preview-wallet';
import { LAUNCH_DDL } from './launch-tables';
import { VOUCHER_DDL, manageStock } from './voucher-stock';
import { voucherAction } from './member-vouchers';

it('issues prepaid stock once, preserving accounting, ownership and recovery during a pause', async () => {
  const pg = new PGlite(),
    db = drizzle(pg) as unknown as AppDb;
  const owner = randomUUID(),
    user = randomUUID(),
    other = randomUUID(),
    survey = randomUUID();
  const admin = (action: string, params = {}) => manageStock(db, owner, owner, { action, ...params });
  const view = async (uid = user) =>
    JSON.parse(JSON.stringify(await voucherAction(db, uid, uid, { action: 'vouchers' })));
  const link = 'https://issuer.invalid/t/fixture';
  const input = {
    lot: 'QW01',
    issuer: '隔離驗收',
    title: '範例禮券',
    face: 50,
    cost: 40,
    terms: '限測試通路使用，不得折現，請於官方頁面出示條碼。',
    surveys: [survey],
    tickets: [{ url: link, ref: 'fixture' }],
  };
  const upload = { input, confirm: '已取得發放授權' };
  try {
    await pg.exec(`
 CREATE TABLE users(id uuid PRIMARY KEY,email text,password_hash text DEFAULT 'fixture',email_verified boolean DEFAULT true,
 role_selected_at timestamptz DEFAULT now(),status text DEFAULT 'active',deleted_at timestamptz,role text DEFAULT 'respondent');
 CREATE TABLE beta_seats(user_id uuid);
 CREATE TABLE member_identities(user_id uuid,confirmed_at timestamptz);
 CREATE TABLE member_sessions(id uuid PRIMARY KEY,user_id uuid,version timestamptz,revoked timestamptz,expires timestamptz);
 CREATE TABLE surveys(id uuid PRIMARY KEY,surveyor_id uuid,title text,status text,type text,external_url text,reward_mode text,reward_points int);
 CREATE TABLE survey_responses(id uuid PRIMARY KEY,survey_id uuid,respondent_id uuid,status text,quality_score int,quality_breakdown jsonb);
 ${PREVIEW_WALLET_DDL}
 ${LAUNCH_DDL}
 ${VOUCHER_DDL}
 ${VOUCHER_DDL}
 INSERT INTO users(id,email) VALUES ('${owner}','staff@example.com'),('${user}','member@example.com'),('${other}','other@example.com');
 INSERT INTO member_sessions SELECT id,id,role_selected_at,NULL,now()+interval '1 hour' FROM users;
 INSERT INTO member_staff(user_id,scope,secret,sid,until_at) VALUES('${owner}','owner',repeat('a',20)::bytea,'${owner}',now()+interval '5 minutes');
 INSERT INTO surveys VALUES('${survey}','${owner}','測試','closed','standard',NULL,'fixed',60);
 INSERT INTO survey_responses SELECT gen_random_uuid(),'${survey}',id,'rewarded',NULL,NULL FROM users WHERE id<>'${owner}';
 INSERT INTO wallets(user_id,cash_balance) SELECT id,60 FROM users WHERE id<>'${owner}';
 INSERT INTO transactions(user_id,type,status,amount,related_survey_id,related_response_id,completed_at)
 SELECT respondent_id,'reward_in','success',60,survey_id,id,now() FROM survey_responses;
 INSERT INTO journal_entries(transaction_id,account_name,debit_amount,credit_amount)
 SELECT id,'wallet_'||user_id,0,60 FROM transactions;
 INSERT INTO transactions(user_id,type,status,amount,related_survey_id,related_response_id,completed_at)
 SELECT '${owner}','reward_out','success',60,survey_id,id,now() FROM survey_responses;
 INSERT INTO journal_entries(transaction_id,account_name,debit_amount,credit_amount)
 SELECT id,'reward_payable',60,0 FROM transactions WHERE type='reward_in'
 UNION ALL SELECT id,'reward_payable',0,60 FROM transactions WHERE type='reward_out'
 UNION ALL SELECT id,'survey_escrow',60,0 FROM transactions WHERE type='reward_out';
 `);
    vi.stubEnv('QW_VOUCHER_SALES', '0');
    vi.stubEnv('QW_VOUCHER_KEY', '');
    expect(await admin('voucherImport', upload)).toBeUndefined();
    vi.stubEnv('QW_VOUCHER_KEY', randomBytes(32).toString('hex'));
    vi.stubEnv('QW_VOUCHER_HOSTS', 'issuer.invalid');
    expect(await manageStock(db, user, user, { action: 'voucherImport', ...upload })).toBeUndefined();
    await expect(
      admin('voucherImport', {
        ...upload,
        input: { ...input, tickets: [{ url: 'https://issuer.invalid.evil.test/t/stolen', ref: 'bad' }] },
      }),
    ).rejects.toThrow();
    expect(await admin('voucherImport', upload)).toEqual({ ok: true });
    await expect(admin('voucherImport', { ...upload, input: { ...input, lot: 'QW02' } })).rejects.toThrow();
    const listing = await admin('voucherInventory');
    expect(JSON.stringify(listing)).not.toContain(link);
    const batches = listing!.batches!;
    expect(batches).toHaveLength(1);
    const id = String(batches[0]!.id);
    expect(JSON.stringify((await pg.query('SELECT * FROM member_voucher_stock')).rows)).not.toContain(link);
    const claim = (uid = user, cost = 40) =>
      voucherAction(db, uid, uid, { action: 'claimVoucher', id, cost, confirm: '確認兌換' });
    await admin('voucherSwitch', { id, enabled: true, confirm: '核准上架' });
    expect(await claim()).toBeUndefined();
    vi.stubEnv('QW_VOUCHER_SALES', '1');
    expect((await view()).available).toBe(60);
    expect(await claim(user, 1)).toBeUndefined();
    await pg.exec(`UPDATE survey_responses SET status='pending_review' WHERE respondent_id='${user}'`);
    expect((await view()).available).toBe(0);
    expect(await claim()).toBeUndefined();
    await pg.exec(`UPDATE survey_responses SET status='rewarded';
 INSERT INTO member_alerts(user_id,kind,magnitude) VALUES('${user}','balance',1)`);
    expect(await claim()).toBeUndefined();
    await pg.exec('UPDATE member_alerts SET resolved=now()');
    await pg.exec("UPDATE member_voucher_stock SET sealed='broken'||sealed");
    await expect(claim()).rejects.toThrow();
    await pg.exec('UPDATE member_voucher_stock SET sealed=substring(sealed from 7)');
    const [first, repeat] = await Promise.all([claim(), claim()]);
    expect(first).toEqual(repeat);
    expect(first).toEqual({ id: expect.any(String) });
    expect(await claim(other)).toBeUndefined();
    expect((await pg.query(`SELECT cash_balance FROM wallets WHERE user_id='${user}'`)).rows).toEqual([
      { cash_balance: 20 },
    ]);
    expect(
      (
        await pg.query(
          "SELECT count(*)::int AS entries,sum(credit_amount-debit_amount)::int AS net FROM journal_entries JOIN transactions ON transactions.id=transaction_id WHERE external_provider='member_voucher'",
        )
      ).rows,
    ).toEqual([{ entries: 2, net: 0 }]);
    await admin('voucherImport', {
      ...upload,
      input: { ...input, lot: 'QW03', tickets: [{ url: link + '-2', ref: 'fixture2' }] },
    });
    const next = String((await admin('voucherInventory'))!.batches![0]!.id);
    await admin('voucherSwitch', { id: next, enabled: true, confirm: '核准上架' });
    await pg.exec(`WITH grant_tx AS (INSERT INTO transactions(user_id,type,amount,status,external_provider) VALUES('${user}','admin_adjustment',100,'success','member_grant') RETURNING id)
    INSERT INTO journal_entries(transaction_id,account_name,debit_amount,credit_amount)
    SELECT id,'wallet_${user}',0,100 FROM grant_tx UNION ALL SELECT id,'platform_adjustment',100,0 FROM grant_tx;
    UPDATE wallets SET cash_balance=cash_balance+100 WHERE user_id='${user}'`);
    expect((await view()).available).toBe(20);
    expect(
      await voucherAction(db, user, user, {
        action: 'claimVoucher',
        id: next,
        cost: 40,
        confirm: '確認兌換',
      }),
    ).toBeUndefined();
    const result = await view();
    expect(result.history).toHaveLength(1);
    expect(JSON.stringify(result)).not.toContain(link);
    await admin('voucherSwitch', { id, enabled: false });
    vi.stubEnv('QW_VOUCHER_SALES', '0');
    const open = { action: 'openVoucher', id: result.history[0].id };
    expect(await voucherAction(db, other, other, open)).toBeUndefined();
    expect(await voucherAction(db, user, user, open)).toEqual({ url: link });
    const cancel = { id: open.id, confirm: '發行方已作廢', caseRef: 'test-case' };
    expect(await admin('voucherVoid', { ...cancel, confirm: false })).toBeUndefined();
    expect(await admin('voucherVoid', cancel)).toEqual({ ok: true });
    expect(await admin('voucherVoid', cancel)).toBeUndefined();
    expect(await voucherAction(db, user, user, open)).toBeUndefined();
    vi.stubEnv('QW_VOUCHER_SALES', '1');
    expect((await view()).available).toBe(60);
    expect((await pg.query(`SELECT cash_balance FROM wallets WHERE user_id='${user}'`)).rows).toEqual([
      { cash_balance: 160 },
    ]);
    expect(
      (
        await pg.query(
          "SELECT sum(credit_amount-debit_amount)::int AS net FROM journal_entries WHERE account_name='voucher_payable'",
        )
      ).rows,
    ).toEqual([{ net: 0 }]);
    await pg.exec('UPDATE member_sessions SET revoked=now()');
    expect(await voucherAction(db, user, user, { action: 'vouchers' })).toBeUndefined();
    expect(await voucherAction(db, user, user, open)).toBeUndefined();
  } finally {
    vi.unstubAllEnvs();
    await pg.close();
  }
}, 60000);

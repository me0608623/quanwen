import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { expect, it } from 'vitest';
import type { AppDb } from '../db';
import { blocked, reconcile } from './coin-monitor';
import { LAUNCH_DDL } from './launch-tables';
it('keeps confirmed gaps on hold until repaired, never freezes a shared device alone, and only runs once per day', async () => {
  const pg = new PGlite(),
    db = drizzle(pg) as unknown as AppDb;
  const user = crypto.randomUUID(),
    actor = crypto.randomUUID();
  try {
    await pg.exec(`
 CREATE TABLE users(id uuid primary key,deleted_at timestamptz,role text default 'respondent',password_hash text default 'synthetic');
 CREATE TABLE beta_seats(user_id uuid);
 CREATE TABLE member_identities(user_id uuid, confirmed_at timestamptz);
 CREATE TABLE member_sessions(id uuid primary key);
 CREATE TABLE surveys(id uuid primary key,surveyor_id uuid);
 CREATE TABLE wallets(id uuid default gen_random_uuid(),user_id uuid,cash_balance int,locked_cash int default 0);
 CREATE TABLE transactions(id uuid primary key,user_id uuid,amount int,external_provider text,related_survey_id uuid,type text,status text,completed_at timestamptz);
 CREATE TABLE journal_entries(id uuid,transaction_id uuid,account_name text,debit_amount int,credit_amount int);
 CREATE TABLE survey_responses(respondent_id uuid,fingerprint_id text,submitted_at timestamptz);
 ${LAUNCH_DDL}
 ${LAUNCH_DDL}
 INSERT INTO users(id) VALUES('${user}'),('${actor}'),(gen_random_uuid());
 UPDATE users SET password_hash=NULL WHERE id='${user}';
 INSERT INTO member_identities VALUES('${user}',now());
 INSERT INTO wallets(user_id,cash_balance) SELECT id,0 FROM users;
 INSERT INTO survey_responses SELECT id,'test',now() FROM users;
 INSERT INTO transactions(id,user_id,amount,external_provider) VALUES(gen_random_uuid(),'${user}',15,'member_grant');
 UPDATE wallets SET cash_balance=15 WHERE user_id='${user}';
 `);
    await reconcile(db);
    await reconcile(db);
    expect((await pg.query('select signals from member_checks')).rows).toEqual([{ signals: 5 }]);
    expect(await blocked(db, user)).toBe(true);
    expect(await blocked(db, actor)).toBe(false);
    const ids = (
      await pg.query<{ id: string }>("SELECT id FROM member_alerts WHERE kind IN ('balance','journal')")
    ).rows;
    expect(ids).toHaveLength(2);
    for (const { id } of ids) expect(await reconcile(db, { id, actor })).toBe(false);
    await pg.exec(`INSERT INTO journal_entries SELECT gen_random_uuid(),id,'wallet_${user}',0,15 FROM transactions
 UNION ALL SELECT gen_random_uuid(),id,'platform_adjustment',15,0 FROM transactions`);
    await reconcile(db);
    expect((await pg.query('select signals from member_checks')).rows).toEqual([{ signals: 5 }]);
    await reconcile(db, true);
    expect((await pg.query('select signals from member_checks')).rows).toEqual([{ signals: 3 }]);
    expect(await blocked(db, user)).toBe(true);
    for (const { id } of ids) expect(await reconcile(db, { id, actor })).toBe(true);
    expect(await blocked(db, user)).toBe(false);
    expect((await pg.query('select sum(cash_balance)::int as total from wallets')).rows).toEqual([
      { total: 15 },
    ]);
    // A compensating transaction must reverse both legs. A wallet-only reversal still balances
    // the wallet but must fail the independent journal check.
    await pg.exec(`INSERT INTO transactions(id,user_id,amount,external_provider)
 VALUES(gen_random_uuid(),'${user}',15,'member_recall');
 INSERT INTO journal_entries SELECT gen_random_uuid(),id,'wallet_${user}',15,0 FROM transactions WHERE external_provider='member_recall';
 INSERT INTO journal_entries SELECT gen_random_uuid(),id,'platform_adjustment',0,15 FROM transactions WHERE external_provider='member_recall';
 UPDATE wallets SET cash_balance=0 WHERE user_id='${user}'`);
    await reconcile(db, true);
    expect(await blocked(db, user)).toBe(false);
    await pg.exec(
      `UPDATE journal_entries SET credit_amount=14 WHERE account_name='platform_adjustment' AND credit_amount=15`,
    );
    await reconcile(db, true);
    expect(await blocked(db, user)).toBe(true);
  } finally {
    await pg.close();
  }
}, 30000);

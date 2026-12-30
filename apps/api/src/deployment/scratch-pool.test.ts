import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { expect, it, vi } from 'vitest';
import type { AppDb } from '../db';
import { PREVIEW_WALLET_DDL } from '../db/preview-wallet';
import { LAUNCH_DDL } from './launch-tables';
import { makeDeck, prices, cost, CardsSchema } from './scratch-deck';
import { settleCards, sweepCards } from './scratch-pool';

it('balances every tier including partial blocks and draws only once per stage', () => {
  for (let n = 1; n <= 50; n++) {
    const cards = prices.map(() => n),
      deck = makeDeck(cards, n * 7 + 3);
    expect(deck.reduce((x, c) => x + c.amount, 0)).toBe(cost(cards));
    for (let tier = 0; tier < 6; tier++) {
      const amounts = deck.filter((c) => c.tier === tier).map((c) => c.amount);
      expect(amounts).toHaveLength(n);
      expect(amounts.reduce((x, y) => x + y, 0)).toBe(n * prices[tier]);
      expect(
        amounts.every((a) => Number.isInteger(a) && a >= prices[tier] * 0.8 && a <= prices[tier] * 1.2),
      ).toBe(true);
    }
  }
  const bronze = makeDeck([0, 10, 0, 0, 0, 0], 10);
  expect(bronze.map((p) => p.amount).sort((a, b) => a - b)).toEqual([8, 9, 9, 10, 10, 10, 10, 11, 11, 12]);
  for (let i = 0; i < 100; i++) {
    const [a, b, c] = makeDeck([0, 3, 0, 0, 0, 0], 100);
    expect(a.slot >= 1 && a.slot <= 33 && b.slot >= 34 && b.slot <= 66 && c.slot >= 67 && c.slot <= 100).toBe(
      true,
    );
  }
  expect(() => makeDeck([1, 1, 1, 0, 0, 0], 2)).toThrow();
  for (const invalid of [[0], [0, 0, 0, 0, 0, -1], [1.1, 0, 0, 0, 0, 0], [1000, 1, 0, 0, 0, 0]])
    expect(CardsSchema.safeParse(invalid).success).toBe(false);
});

it('serializes retries, waits for review and reallocates leftover cards once without paying rejected or own responses', async () => {
  const pg = new PGlite(),
    db = drizzle(pg) as unknown as AppDb;
  vi.stubEnv('QW_CLOSED_BETA', '1');
  vi.stubEnv('QW_TRUST_FIXTURES', '0');
  const id = crypto.randomUUID(),
    owner = crypto.randomUUID(),
    a = crypto.randomUUID(),
    b = crypto.randomUUID(),
    c = crypto.randomUUID(),
    d = crypto.randomUUID();
  try {
    await pg.exec(`CREATE TABLE users(id uuid primary key,email text);
 CREATE TABLE member_sessions(id uuid primary key);
 CREATE TABLE surveys(id uuid primary key,surveyor_id uuid,status text);
 CREATE TABLE survey_responses(id uuid primary key default gen_random_uuid(),survey_id uuid,respondent_id uuid,status text,quality_score integer,quality_breakdown jsonb,submitted_at timestamptz DEFAULT now());
 ${PREVIEW_WALLET_DDL}
 ${LAUNCH_DDL}
 INSERT INTO users SELECT * FROM (VALUES ('${owner}'::uuid,'owner'),('${a}','a'),('${b}','b'),('${c}','c'),('${d}','d')) AS x;
 INSERT INTO wallets(user_id) SELECT id FROM users;
 INSERT INTO surveys VALUES('${id}','${owner}','published');
 INSERT INTO scratch_pools(survey_id,deck,balance) VALUES('${id}','[{"tier":1,"slot":1,"amount":9},{"tier":1,"slot":9,"amount":11}]',20);
 INSERT INTO survey_responses(survey_id,respondent_id,status) VALUES
 ('${id}','${owner}','rewarded'),('${id}','${a}','rewarded'),('${id}','${b}','pending_review'),('${id}','${c}','rejected'),('${id}','${d}','submitted');`);
    const summary = async () =>
      (await pg.query(`SELECT balance,entered,finished FROM scratch_pools`)).rows[0];
    await Promise.all([settleCards(db, id), settleCards(db, id)]);
    expect(await summary()).toEqual({ balance: 11, entered: 1, finished: false });
    await pg.exec(
      `UPDATE surveys SET status='closed';UPDATE survey_responses SET status='rejected' WHERE respondent_id='${d}'`,
    );
    await settleCards(db, id);
    expect(await summary()).toEqual({ balance: 11, entered: 1, finished: false });
    await pg.exec(
      `UPDATE survey_responses SET status='submitted',quality_breakdown='{"manuallyApproved":true}' WHERE respondent_id='${b}'`,
    );
    await sweepCards(db, () => {
      throw new Error('unexpected error');
    });
    await settleCards(db, id);
    expect(await summary()).toEqual({ balance: 0, entered: 2, finished: true });
    expect(
      (await pg.query('SELECT user_id,cash_balance FROM wallets WHERE cash_balance>0 ORDER BY cash_balance'))
        .rows,
    ).toEqual([
      { user_id: a, cash_balance: 9 },
      { user_id: b, cash_balance: 11 },
    ]);
    expect(
      (await pg.query('SELECT sum(debit_amount-credit_amount)::int AS net FROM journal_entries')).rows,
    ).toEqual([{ net: 0 }]);
  } finally {
    vi.unstubAllEnvs();
    await pg.close();
  }
}, 120000);

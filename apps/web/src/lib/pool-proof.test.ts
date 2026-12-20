// @vitest-environment node
import { createHash, createHmac } from 'node:crypto';
import { it, expect } from 'vitest';
import { verifyPool } from './pool-proof';

it('independently verifies winners, original seal, ticket roster, payouts and refunds', async () => {
  const hash = (t: string) => createHash('sha256').update(t).digest('hex');
  const seed = hash('test');
  const rank = (ticket: string) => createHmac('sha256', seed).update(ticket).digest('hex');
  const tickets = [hash('a'), hash('b'), hash('c')].sort();
  const winner = [...tickets].sort((a, b) => rank(a).localeCompare(rank(b)))[0];
  const p = {
    surveyId: 'id',
    amount: 50,
    slots: 1,
    total: 50,
    paid: 50,
    refunded: 0,
    seed,
    openedAt: 'before',
    settledAt: 'after',
    commitment: hash('qw-pool-v1|id|50|1|' + seed),
    eligibleDigest: hash(tickets.join('\n')),
    entries: tickets.map((ticket) => ({ ticket, winner: ticket === winner })),
  };
  expect(await verifyPool(p, 'id', p.commitment)).toBe(true);
  expect(await verifyPool(p, 'id', hash('changed'))).toBe(false);
  for (const patch of [
    { amount: 49 },
    { seed: hash('other') },
    { refunded: 1 },
    { paid: 0 },
    { entries: p.entries.slice(1) },
    { entries: p.entries.map((e) => ({ ...e, winner: !e.winner })) },
    { entries: [p.entries[0], ...p.entries] },
  ])
    expect(await verifyPool({ ...p, ...patch }, 'id')).toBe(false);
});

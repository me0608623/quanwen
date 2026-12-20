export interface PoolProof {
  surveyId: string;
  amount: number;
  slots: number;
  total: number;
  commitment: string;
  seed: string | null;
  entries: { ticket: string; winner: boolean }[];
  eligibleDigest: string | null;
  openedAt: string;
  settledAt: string | null;
  paid: number | null;
  refunded: number | null;
}

const hex = (data: ArrayBuffer) =>
  Array.from(new Uint8Array(data), (v) => v.toString(16).padStart(2, '0')).join('');
const utf8 = (value: string) => new TextEncoder().encode(value);
const sha = async (value: string) => hex(await crypto.subtle.digest('SHA-256', utf8(value)));

export async function verifyPool(p: PoolProof, id: string, original?: string) {
  const validHex = /^[0-9a-f]{64}$/;
  if (
    !p.settledAt ||
    !p.seed ||
    !validHex.test(p.seed) ||
    p.surveyId !== id ||
    !Number.isSafeInteger(p.amount) ||
    p.amount < 1 ||
    !Number.isSafeInteger(p.slots) ||
    p.slots < 1 ||
    (original && p.commitment !== original) ||
    p.total !== p.amount * p.slots ||
    p.commitment !== (await sha(['qw-pool-v1', id, p.amount, p.slots, p.seed].join('|')))
  )
    return false;
  const tickets = p.entries.map((e) => e.ticket).sort();
  if (
    tickets.some((t) => !validHex.test(t)) ||
    new Set(tickets).size !== tickets.length ||
    p.eligibleDigest !== (await sha(tickets.join('\n')))
  )
    return false;
  const key = await crypto.subtle.importKey('raw', utf8(p.seed), { name: 'HMAC', hash: 'SHA-256' }, false, [
    'sign',
  ]);
  const ranks: { ticket: string; rank: string }[] = [];
  for (let i = 0; i < tickets.length; i += 128) {
    ranks.push(
      ...(await Promise.all(
        tickets.slice(i, i + 128).map(async (ticket) => ({
          ticket,
          rank: hex(await crypto.subtle.sign('HMAC', key, utf8(ticket))),
        })),
      )),
    );
  }
  ranks.sort((a, b) => a.rank.localeCompare(b.rank) || a.ticket.localeCompare(b.ticket));
  const winners = new Set(ranks.slice(0, p.slots).map((x) => x.ticket));
  return (
    p.entries.every((x) => winners.has(x.ticket) === x.winner) &&
    p.paid === winners.size * p.amount &&
    p.refunded === p.total - p.paid
  );
}

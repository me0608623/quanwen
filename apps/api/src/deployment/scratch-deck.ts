import { randomInt } from 'node:crypto';
import { z } from 'zod';
export const prices = [5, 10, 20, 50, 100, 500] as const;
export const CardsSchema = z
  .array(z.number().int().min(0).max(1000))
  .length(prices.length)
  .refine((a) => a.reduce((v, n) => v + n, 0) <= 1000);
export function cardsOf(theme: unknown) {
  const raw = (theme as { cards?: unknown } | null)?.cards;
  return raw === undefined ? [] : CardsSchema.parse(raw);
}
export function cost(cards: number[]) {
  return cards.reduce((n, count, i) => n + count * prices[i], 0);
}
export type Prize = { tier: number; amount: number; slot: number };
function shuffle<T>(a: T[]) {
  for (let i = a.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}
// Each ten-card block uses a mirrored 1:2:4:2:1 distribution.
// A partial block uses mirrored random pairs and, when odd, one par card.
export function makeDeck(cards: number[], target: number) {
  CardsSchema.parse(cards);
  const deck: Prize[] = [];
  cards.forEach((count, tier) => {
    const price = prices[tier],
      max = price / 5,
      half = Math.round(max / 2);
    const put = (delta: number) => deck.push({ tier, amount: price + delta, slot: 0 });
    for (; count >= 10; count -= 10)
      for (const delta of [-max, -half, -half, 0, 0, 0, 0, half, half, max]) put(delta);
    for (; count >= 2; count -= 2) {
      const d = randomInt(1, max + 1);
      put(d);
      put(-d);
    }
    if (count) put(0);
  });
  if (!Number.isSafeInteger(target) || target < deck.length) throw new RangeError('card quota');
  shuffle(deck);
  deck.forEach((p, i) => {
    const start = Math.floor((target * i) / deck.length) + 1;
    p.slot = randomInt(start, Math.floor((target * (i + 1)) / deck.length) + 1);
  });
  return deck;
}
export function extras<T>(entries: T[], n: number) {
  return shuffle([...entries]).slice(0, n);
}

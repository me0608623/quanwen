import { describe, expect, it } from 'vitest';
import { arm, balanceRotation, firstDay } from './experiment';

const odd = '123e4567-e89b-12d3-a456-426614174001';
const start = Date.UTC(2026, 11, 25, 16); // firstDay midnight Asia/Taipei (UTC+8)
describe('experiment', () => {
  it('assigns B only from firstDay midnight Taipei with odd-last-hex UUID', () => {
    expect(firstDay).toBe('2026-12-26');
    expect(arm(odd, start - 1)).toBe('A');
    expect(arm(odd, start)).toBe('B');
    expect(arm('123e4567-e89b-12d3-a456-426614174002', start)).toBe('A');
    for (const bad of ['nope', '123e4567-e89b-12d3-a456-42661417400']) expect(arm(bad, start)).toBe('A');
  });
  it('swaps first urgent into first three while protecting new', () => {
    expect(balanceRotation(['new', 'x', 'y', 'urgent'], true, true)).toEqual(['new', 'x', 'urgent', 'y']);
    expect(balanceRotation(['new', 'new', 'new', 'urgent'], true, true)).toEqual(['new', 'new', 'new', 'urgent']);
  });
  it('preserves order and frequencies when disabled and never mutates input', () => {
    const slots = ['new', 'x', 'y', 'urgent'];
    expect(balanceRotation(slots, false, true)).toEqual(slots);
    expect(balanceRotation(slots, true, false)).toEqual(slots);
    balanceRotation(slots, true, true);
    expect(slots).toEqual(['new', 'x', 'y', 'urgent']);
  });
});

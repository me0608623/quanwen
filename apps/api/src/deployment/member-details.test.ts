import { describe, expect, it } from 'vitest';
import { parseDetails } from './member-details';

const base = { displayName: 'Ada', ageRange: 'under_18', gender: 'male', region: '台北市', occupation: 'student' };
const named = (displayName: unknown) => parseDetails({ ...base, displayName });

describe('parseDetails', () => {
  it('accepts a valid body and normalizes a unicode nickname', () => {
    expect(parseDetails(base)).toEqual(base);
    expect(named('\u3000 小明\u2003')).toEqual({ ...base, displayName: '小明' });
    expect(named('😀'.repeat(30))?.displayName).toBe('😀'.repeat(30));
    expect(named('😀'.repeat(31))).toBeNull();
  });
  it('rejects unusable nicknames', () => {
    for (const displayName of ['', ' \t ', 'a'.repeat(31), '\u200b', 'A\u0000B', 'ab\u202Ecba', '\u200Fbob', 'x\ud800', '\udc00', 5]) expect(named(displayName)).toBeNull();
  });
  it('refuses extra role, id, balance and emailVerified fields', () => {
    for (const extra of [{ role: 'admin' }, { id: 1 }, { balance: 0 }, { emailVerified: true }]) expect(parseDetails({ ...base, ...extra })).toBeNull();
    expect(parseDetails({ ...base, region: undefined })).toBeNull();
    expect(parseDetails({ displayName: 'Ada' })).toBeNull();
  });
  it('refuses unknown choices', () => {
    for (const bad of [{ ageRange: 'under_18 ' }, { gender: 'other' }, { region: '台北' }, { occupation: '' }, { ageRange: 25 }]) expect(parseDetails({ ...base, ...bad })).toBeNull();
  });
  it('refuses non-objects and non-plain objects', () => {
    for (const body of [null, undefined, 42, 'Ada', [], new Map(), new Date()]) expect(parseDetails(body)).toBeNull();
  });
  it('accepts the remaining allowed choices', () => {
    const full = { displayName: 'Ada', ageRange: '55_plus', gender: 'prefer_not_to_say', region: '連江縣', occupation: 'other' };
    expect(parseDetails(full)).toEqual(full);
    expect(parseDetails(Object.assign(Object.create(null), full))).toEqual(full);
  });
  it('supports clearing optional fields', () => {
    const cleared = { displayName: 'Ada', ageRange: null, gender: null, region: null, occupation: null };
    expect(parseDetails(cleared)).toEqual(cleared);
    expect(parseDetails({ ...base, region: null })).toEqual({ ...base, region: null });
  });
});

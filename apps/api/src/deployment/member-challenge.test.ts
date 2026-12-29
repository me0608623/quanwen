import { describe, expect, it } from 'vitest';
import { challengeDigest, issueChallenge, validPassphrase } from './member-challenge';

const HEX64 = /^[0-9a-f]{64}$/;
const CODE = 'ab'.repeat(32);

describe('issueChallenge', () => {
  it('issues distinct random codes with purpose-bound digests, 30/15-minute TTLs and no echoed secret', () => {
    const a = issueChallenge('verify');
    const b = issueChallenge('reset');
    expect(a.code).toMatch(HEX64);
    expect(b.code).toMatch(HEX64);
    expect(a.code).not.toBe(b.code);
    expect(a.ttlMinutes).toBe(30);
    expect(b.ttlMinutes).toBe(15);
    for (const { code, digest } of [a, b]) expect(digest).not.toContain(code.slice(0, 16));
    expect(challengeDigest('verify', a.code)).toBe(a.digest);
    expect(challengeDigest('reset', a.code)).not.toBe(a.digest);
    expect(challengeDigest('reset', b.code)).toBe(b.digest);
  });
});

describe('challengeDigest', () => {
  it('isolates verify from reset digests of the same code', () => {
    expect(challengeDigest('verify', CODE)).toMatch(HEX64);
    expect(challengeDigest('reset', CODE)).toMatch(HEX64);
    expect(challengeDigest('verify', CODE)).not.toBe(challengeDigest('reset', CODE));
  });

  it('rejects malformed types and lengths, including a trailing newline', () => {
    const bad = [null, undefined, 42, {}, [CODE], '', 'ab'.repeat(31), 'ab'.repeat(33), 'AB'.repeat(32), 'gg'.repeat(32), `${CODE}\n`, `\n${CODE}`];
    for (const code of bad) expect(challengeDigest('verify', code)).toBeNull();
  });
});

describe('validPassphrase', () => {
  it('accepts non-blank strings of >=15 code points and <=72 UTF-8 bytes', () => {
    for (const value of ['a'.repeat(15), 'é'.repeat(36), '😀'.repeat(18), '😀'.repeat(14) + 'ab']) expect(validPassphrase(value)).toBe(true);
  });

  it('rejects blank, NUL, short, over-long, lone-surrogate and non-string values', () => {
    const bad = ['', '   ', 'a'.repeat(14), 'a'.repeat(73), 'é'.repeat(37), '😀'.repeat(8), '😀'.repeat(18) + 'a', 'a'.repeat(14) + '\0', 'a'.repeat(14) + '\ud800', '\udc00' + 'a'.repeat(14)];
    const nonStrings = [null, undefined, 42, {}, [], Buffer.from('a'.repeat(15))];
    for (const value of [...bad, ...nonStrings]) expect(validPassphrase(value)).toBe(false);
  });
});

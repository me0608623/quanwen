import { describe, expect, it } from 'vitest';
import { memberEmail } from './member-email';

describe('memberEmail', () => {
  it('normalizes valid emails', () => {
    expect(memberEmail('  User+Tag@Example.COM ')).toBe('user+tag@example.com');
    expect(memberEmail('First.Last_1@example.com')).toBe('first.last_1@example.com');
    expect(memberEmail('a_b@sub-domain.example.com')).toBe('a_b@sub-domain.example.com');
  });
  it('returns null for invalid values', () => {
    expect(memberEmail(7)).toBeNull();
    expect(memberEmail('.dot@example.com')).toBeNull();
    expect(memberEmail('two..dots@example.com')).toBeNull();
    expect(memberEmail('trail.@example.com')).toBeNull();
    expect(memberEmail('bad@-example.com')).toBeNull();
    expect(memberEmail('a@example')).toBeNull();
    expect(memberEmail('a@example.invalid')).toBeNull();
    expect(memberEmail(`${'a'.repeat(65)}@example.com`)).toBeNull();
    expect(memberEmail(`a@${'a'.repeat(64)}.example.com`)).toBeNull();
  });
});

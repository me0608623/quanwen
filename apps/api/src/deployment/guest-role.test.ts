import { describe, expect, it } from 'vitest';

import { parseGuestRole } from './guest-role';

function expectNull(body: unknown): void {
  expect(() => parseGuestRole(body)).not.toThrow();
  expect(parseGuestRole(body)).toBeNull();
}

describe('parseGuestRole', () => {
  it('returns the literal role for a valid guest body', () => {
    expect(parseGuestRole({ guest: 'surveyor' })).toBe('surveyor');
    expect(parseGuestRole({ guest: 'respondent' })).toBe('respondent');
    expect(parseGuestRole(JSON.parse('{"guest":"respondent"}'))).toBe('respondent');
  });

  it('returns null without throwing for non-objects and invalid roles', () => {
    const invalid: unknown[] = [
      null,
      undefined,
      'guest',
      7,
      true,
      [],
      ['surveyor'],
      {},
      { guest: 'owner' },
      { guest: 'merchant' },
      { guest: 'unknown' },
      { guest: 'Surveyor' },
      { guest: '' },
      { guest: 1 },
      { guest: null },
    ];
    for (const body of invalid) {
      expectNull(body);
    }
  });

  it('returns null when extra fields are present', () => {
    expectNull({ guest: 'surveyor', role: 'surveyor' });
    expectNull({ guest: 'respondent', code: 1 });
    expectNull({ role: 'surveyor' });
    expectNull({ code: 'surveyor' });
  });

  it('returns null for nested payloads', () => {
    expectNull({ guest: { guest: 'surveyor' } });
    expectNull({ guest: ['surveyor'] });
    expectNull({ guest: { role: 'respondent' } });
  });

  it('returns null when guest is inherited', () => {
    expectNull(Object.create({ guest: 'surveyor' }));
    expectNull(Object.create({ guest: 'respondent' }));
  });
});

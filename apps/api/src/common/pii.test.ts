import { expect, it } from 'vitest';
import { isContactField, maskIdentifiers, redactPayload } from './pii';

it('masks identifiers split by invisible characters, including report keys', () => {
  const text = '09\u200b12-345-678 / test\u2060user＠example.test';
  expect(maskIdentifiers(text)).toBe('[已遮蔽] / [已遮蔽]');
  expect(redactPayload({ [text]: ['０９１２３４５６７８'] }))
    .toEqual({ '[已遮蔽] / [已遮蔽]': ['[已遮蔽]'] });
  expect(isContactField('真 實 姓\u200b名')).toBe(true);
  expect(isContactField('Ｅ－ｍａｉｌ')).toBe(true);
  expect(maskIdentifiers('第 8 題，2026-12-20')).toBe('第 8 題，2026-12-20');
});

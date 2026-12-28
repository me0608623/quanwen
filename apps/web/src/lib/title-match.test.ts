import { describe, expect, it } from 'vitest';
import { titleFilter } from './title-match';

describe('titleFilter', () => {
  it('matches CJK queries against CJK titles', () => {
    const match = titleFilter('証券');
    expect(match('国債証券')).toBe(true);
    expect(match('株式')).toBe(false);
  });

  it('matches fullwidth Latin normalized to ASCII', () => {
    const match = titleFilter('ＡＰＩ');
    expect(match('API design')).toBe(true);
    expect(match('guide')).toBe(false);
  });

  it('matches terms appearing in reversed order', () => {
    const match = titleFilter('guide api');
    expect(match('The API Guide')).toBe(true);
  });

  it('fails when any term is missing', () => {
    const match = titleFilter('api missing');
    expect(match('api guide')).toBe(false);
  });

  it('matches everything for whitespace-only queries', () => {
    const match = titleFilter('   ');
    expect(match('anything')).toBe(true);
    expect(match('')).toBe(true);
  });

  it('treats punctuation literally and never throws', () => {
    expect(() => titleFilter('[.*+]')).not.toThrow();
    const match = titleFilter('C++ (beta)');
    expect(match('Learning C++ (beta)')).toBe(true);
    expect(match('Cxx beta')).toBe(false);
  });
});

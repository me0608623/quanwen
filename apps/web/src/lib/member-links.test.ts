import { describe, expect, it } from 'vitest';
import { memberHome, memberLink, surveyRef } from './member-links';

const ID = '3f2b8c64-9d1e-4a7b-8f2c-5d6e7a8b9c0d';

describe('member-links', () => {
  it('surveyRef accepts only a canonical lowercase UUID', () => {
    expect(surveyRef(ID)).toBe(ID);
    const invalid = [
      ID + '\n',
      '3F2B8C64-9D1E-4A7B-8F2C-5D6E7A8B9C0D',
      42,
      '3f2b8c64--9d1e-4a7b-8f2c-5d6e7a8b9c0d',
      '//outside.example',
      ID + '%3Fsurvey%3D1',
    ];
    for (const value of invalid) expect(surveyRef(value)).toBeNull();
  });
  it('memberLink builds auth links with optional survey', () => {
    expect(memberLink('login')).toBe('/auth/login');
    expect(memberLink('register')).toBe('/auth/register');
    expect(memberLink('login', ID)).toBe('/auth/login?survey=' + ID);
    expect(memberLink('register', ID + '\n')).toBe('/auth/register');
  });
  it('memberHome maps roles to fixed destinations', () => {
    expect(memberHome('surveyor')).toBe('/dashboard');
    expect(memberHome('surveyor', ID)).toBe('/dashboard');
    expect(memberHome('respondent')).toBe('/tasks');
    expect(memberHome('respondent', ID)).toBe('/tasks/' + ID);
    expect(memberHome('respondent', '//outside.example')).toBe('/tasks');
  });
});

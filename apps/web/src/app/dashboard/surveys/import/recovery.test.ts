import { afterEach, expect, it } from 'vitest';
import { cachePreview, readSnapshot, snapshotKey, canRecover } from './recovery';
import { clearEditorDrafts } from '@/lib/draft-storage';
import { SESSION_OWNER } from '@/lib/token';
import type { ImportResult } from '@/hooks/use-surveys';

const preview: ImportResult = {
  status: 'preview',
  id: '',
  questionsCount: 1,
  warnings: [],
  template: {
    survey: {
      title: '通勤',
      type: 'standard',
      rewardPoints: 0,
      questions: [{ type: 'text', title: '每天通勤多久？', isRequired: true }],
    },
  },
};
const key = snapshotKey('aa');
afterEach(() => {
  sessionStorage.clear();
  localStorage.clear();
});

it('只保留同一帳號、同一分頁的已驗證題目，排除同意狀態與來源資料', () => {
  const result = { ...preview, rights: true, raw: 'source file', url: 'https://example.org' };
  expect(cachePreview(key, 'text', result)).toBe(true);
  expect(readSnapshot(key, ['text'])?.result).toEqual(preview);
  expect(readSnapshot(snapshotKey('bb'), ['text'])).toBeNull();
  localStorage.setItem(SESSION_OWNER, 'bb');
  expect(cachePreview(key, 'text', result)).toBe(false);
  expect(readSnapshot(key, ['text'])).toBeNull();
  localStorage.setItem(SESSION_OWNER, 'aa');
  clearEditorDrafts();
  expect(readSnapshot(key, ['text'])).toBeNull();
});

it('逾時、未知來源、失效暫存一律丟棄', () => {
  for (const raw of [
    'invalid',
    JSON.stringify({ at: Date.now() - 86400000, source: 'text', result: preview }),
    JSON.stringify({ at: Date.now(), source: 'pdf', result: preview }),
  ]) {
    sessionStorage.setItem(key, raw);
    expect(readSnapshot(key, ['text'])).toBeNull();
    expect(sessionStorage.getItem(key)).toBeNull();
  }
});

it('排除連結、電子郵件、填答及尚未驗證的資料', () => {
  for (const value of [
    { externalUrl: 'https://example.org' },
    { title: 'email@example.org' },
    { answers: ['a'] },
  ]) {
    expect(canRecover({ ...preview, template: { survey: { ...preview.template!.survey, ...value } } })).toBe(
      false,
    );
  }
  expect(canRecover({ ...preview, status: 'draft' })).toBe(false);
});

import { expect, it } from 'vitest';
import { publishNotice } from './publish-notice';

it('only promises the background scan for an opted-in internal survey', () => {
  const standard = { type: 'standard', aiReviewEnabled: true };
  expect(publishNotice(standard)).toContain('AI 會在背景掃描');
  expect(publishNotice({ ...standard, aiReviewEnabled: false })).toContain('未啟用 AI');
  expect(publishNotice({ type: 'standard' })).not.toContain('AI 會在背景掃描');
  expect(publishNotice({ ...standard, externalUrl: 'https://example.invalid' })).toContain('外部問卷');
  expect(publishNotice({ ...standard, type: 'mutual' })).toContain('配對');
});

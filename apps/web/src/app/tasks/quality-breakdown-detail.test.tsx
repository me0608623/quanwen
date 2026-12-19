import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { QualityBreakdownDetail } from './quality-breakdown-detail';

afterEach(cleanup);

it('shows the actual disposition even if model prose contradicts timing and approval', () => {
  render(<QualityBreakdownDetail status="pending_review" statusLabel="待人工審核" breakdown={{
    status: 'suspicious', finalScore: 77, behaviorScore: 69, llmScore: 82,
    llmModel: 'glm-4.7-flash', llmReasoning: '填答速度過快，判定為通過。',
    signalScores: { attentionCheck: 0, timing: 100 },
  }} />);
  expect(screen.getByText(/綜合品質分 77 · 待人工審核/)).toBeTruthy();
  expect(screen.getByText(/AI 複評.*GLM-4.7-Flash.*82 分/)).toBeTruthy();
  expect(screen.getByText(/有注意力檢核題答錯/)).toBeTruthy();
  expect(screen.queryByText(/速度過快|判定為通過|我要申訴/)).toBeNull();
});

it('labels the backup, showing the appeal path only for rejected records', () => {
  render(<QualityBreakdownDetail status="rejected" statusLabel="未通過" breakdown={{
    status: 'rejected', finalScore: 32, llmModel: 'glm-4.5-flash', llmRequestedModel: 'glm-4.7-flash',
  }} />);
  expect(screen.getByText(/自動改用免費 GLM-4.5-Flash/)).toBeTruthy();
  expect(screen.getByText(/我要申訴/)).toBeTruthy();
  expect(screen.queryByText(/檢核題答錯/)).toBeNull();
});

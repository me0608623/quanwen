import { EvidenceBrief } from './evidence-brief';
import { expect, it, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { QueryClientProvider, QueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { RecruitmentPanel } from './recruitment-panel';
vi.mock('@/lib/api', () => ({ api: { get: vi.fn() } }));
const groups = {
  questionId: 'q',
  type: 'single_choice',
  title: '居住地',
  optionCounts: [
    { label: '北區', count: 60 },
    { label: '南區', count: 10 },
  ],
};
const items = [{ ...groups, questionId: 'h', title: 'private', excludeFromInsights: true }, groups];
function show(fixed: boolean, total = 70) {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <RecruitmentPanel id="one" items={items} target={100} total={total} minutes={6} fixed={fixed} />
    </QueryClientProvider>,
  );
  expect(screen.queryByRole('combobox')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: /招募與填答成效/ }));
}
it('computes scenario gaps from specified proportions, with no writes or protected questions', async () => {
  vi.mocked(api.get).mockResolvedValueOnce({
    data: {
      funnel: { seen: 120, clicked: 80, started: 60, sent: 45, valid: 42 },
      paused: [
        { question: 'q', count: 7 },
        { question: 'h', count: 5 },
      ],
    },
  });
  show(true);
  expect(await screen.findByText(/填答完成率 75.0%，曝光至有效 35.0%/)).toBeTruthy();
  expect(screen.getByText(/第 2 題/)).toBeTruthy();
  expect(screen.queryByText(/private/)).toBeNull();
  fireEvent.change(screen.getByRole('combobox'), { target: { value: 'q' } });
  const [a, b] = screen.getAllByRole('spinbutton');
  fireEvent.change(a, { target: { value: '50' } });
  expect(screen.getByText(/合計須為/)).toBeTruthy();
  fireEvent.change(b, { target: { value: '50' } });
  expect(screen.getByText(/尚缺 40 份。.*超出原定總數 10 份/)).toBeTruthy();
  expect(screen.getByText(/1,200 問幣/)).toBeTruthy();
  expect(api.get).toHaveBeenCalledWith('/surveys/one/conversion');
});
it('suppresses small groups, discounts and automatic reward changes', async () => {
  vi.mocked(api.get).mockResolvedValueOnce({ data: { funnel: null, paused: [] } });
  show(false);
  expect(await screen.findByText(/不足 10 位/)).toBeTruthy();
  expect(screen.queryByText(/問幣/)).toBeNull();
});

it('anchors the summary to valid answers, preserving ties, original numbering and zero ratings', () => {
  const { container } = render(
    <EvidenceBrief
      total={50}
      items={[
        { ...groups, totalAnswers: 20, excludeFromInsights: true, title: '保護題' },
        {
          ...groups,
          questionId: 'two',
          totalAnswers: 4,
          optionCounts: [
            { label: '北', count: 2 },
            { label: '南', count: 2 },
          ],
        },
        { ...groups, type: 'rating', questionId: 'three', totalAnswers: 6, averageRating: 0 },
      ]}
    />,
  );
  expect(container.textContent).not.toContain('保護題');
  expect(container.textContent).toContain('第 2 題');
  expect(container.textContent).toContain('並列最多，2 / 4 人（50.0%）');
  expect(container.textContent).toContain('平均 0.00 分');
});

it('includes skipped grouping items in the total seat requirement', async () => {
  vi.mocked(api.get).mockResolvedValueOnce({data:{funnel:null,paused:[]}});
  show(false, 80);
  await screen.findByText(/不足 10 位/);
  fireEvent.change(screen.getByRole('combobox'),{target:{value:'q'}});
  for(const el of screen.getAllByRole('spinbutton')) fireEvent.change(el,{target:{value:'50'}});
  expect(screen.getByText(/超出原定總數 20 份/)).toBeTruthy();
});

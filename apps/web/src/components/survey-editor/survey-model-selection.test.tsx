import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { api } from '@/lib/api';
import type { SurveyModel } from '@/lib/survey-models';
import { AiDraftPanel } from './ai-draft-panel';
import { AntiCheatPanel } from './anti-cheat-panel';

vi.mock('@/lib/api', () => ({ api: { get: vi.fn(), post: vi.fn() } }));
afterEach(() => {
  vi.resetAllMocks();
  vi.restoreAllMocks();
});

const m45 = 'glm-4.5-flash';
const m47 = 'glm-4.7-flash';
const choose = (label: string, value: SurveyModel) =>
  fireEvent.change(screen.getByRole('combobox', { name: label }), { target: { value } });
const click = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));

it('retains the original draft model and the last successful replacement on error', async () => {
  const apply = vi.fn();
  const client = new QueryClient();
  vi.mocked(api.get).mockResolvedValue({ data: null });
  vi.mocked(api.post)
    .mockResolvedValueOnce({ data: {
      model: m45, title: '餐飲習慣', questions: [{ type: 'text', title: '哪裡用餐？' }],
    } })
    .mockResolvedValueOnce({ data: { model: m47, question: { type: 'text', title: '幾點用餐？' } } })
    .mockRejectedValueOnce(new Error('unavailable'));
  render(<QueryClientProvider client={client}><AiDraftPanel onApply={apply} /></QueryClientProvider>);
  click('AI 草稿生成');
  choose('草稿模型', m45);
  expect(api.post).not.toHaveBeenCalled();
  fireEvent.change(screen.getByPlaceholderText(/大學生對 AI/), { target: { value: '餐飲習慣' } });
  click('產生草稿');
  await screen.findByText('草稿由 GLM-4.5-Flash 生成');
  expect(api.post).toHaveBeenCalledWith('/ai/generate-questions', expect.objectContaining({ model: m45 }), expect.anything());
  choose('草稿模型', m47);
  expect(api.post).toHaveBeenCalledTimes(1);
  click('換一題');
  await screen.findByText('已用 GLM-4.7-Flash 換題');
  expect(api.post).toHaveBeenLastCalledWith('/surveys/ai-regenerate-question', expect.objectContaining({ model: m47 }), expect.anything());
  expect(screen.getByText('草稿由 GLM-4.5-Flash 生成')).toBeTruthy();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  click('換一題');
  await screen.findByText(/原草稿已保留/);
  click('套用到編輯器');
  expect(apply.mock.calls[0][0].questions[0].title).toBe('幾點用餐？');
  client.clear();
});

it('resets recommendations on model switch and keeps skip targets when adding checks', async () => {
  const apply = vi.fn();
  const client = new QueryClient();
  const checks = [{ insertAfterIndex: 1, question: {
    type: 'text', title: '請填 2', correctValue: '2', kind: 'instruction',
  } }];
  vi.mocked(api.get)
    .mockResolvedValueOnce({ data: { model: m47, checks } })
    .mockResolvedValueOnce({ data: { model: m45, decision: 'approve', score: 93,
      redFlags: [], warnings: [], compliments: [], estimatedCompletionRate: 90 } })
    .mockResolvedValueOnce({ data: { model: m45, checks } });
  function Panel() {
    const [model, setModel] = useState<SurveyModel>(m47);
    return <AntiCheatPanel model={model} onModelChange={setModel} persistModel surveyId="s"
      onApplyChecks={apply} questions={[
        { type: 'text', title: 'A', sortOrder: 0, isRequired: true, config: { skipLogic: [{ skipToQuestionIndex: 1 }] } },
        { type: 'text', title: 'B', sortOrder: 1, isRequired: true },
      ]} />;
  }
  render(<QueryClientProvider client={client}><Panel /></QueryClientProvider>);
  click('生成檢核題');
  fireEvent.click(await screen.findByRole('checkbox'));
  choose('審核模型', m45);
  expect(screen.queryByRole('checkbox')).toBeNull();
  expect(api.get).toHaveBeenCalledTimes(1);
  click('取得預審');
  await screen.findByText('預審由 GLM-4.5-Flash 完成');
  expect(api.get).toHaveBeenLastCalledWith('/surveys/s/ai-design/pre-review', expect.objectContaining({ params: { model: m45 } }));
  click('生成檢核題');
  await screen.findByText('檢核題由 GLM-4.5-Flash 生成');
  expect(api.get).toHaveBeenLastCalledWith('/surveys/s/ai-design/anti-cheat', expect.objectContaining({ params: { model: m45 } }));
  expect((screen.getByRole('checkbox') as HTMLInputElement).checked).toBe(false);
  fireEvent.click(screen.getByRole('checkbox'));
  click(/套用選中的 1 題/);
  const next = apply.mock.calls[0][0];
  expect(next[0].config.skipLogic[0].skipToQuestionIndex).toBe(2);
  expect(next[1].config.correctValue).toBe('2');
  client.clear();
});

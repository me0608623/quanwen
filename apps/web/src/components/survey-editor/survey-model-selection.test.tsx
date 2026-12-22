import { IndustryTemplates } from './industry-templates';
import { INDUSTRIES } from '@/lib/survey-templates';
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

it('keeps checks within 50 questions when the unsaved draft grows after generation', async () => {
  const apply = vi.fn();
  const client = new QueryClient();
  const panel = (length: number) => (
    <QueryClientProvider client={client}>
      <AntiCheatPanel model={m47} onModelChange={vi.fn()} persistModel surveyId="s"
        onApplyChecks={apply} questions={Array.from({ length }, (_, sortOrder) => ({
          type: 'text', title: '問題', sortOrder, isRequired: true,
        }))} />
    </QueryClientProvider>
  );
  vi.mocked(api.get).mockResolvedValueOnce({ data: { checks: [1, 2].map(insertAfterIndex => ({
    insertAfterIndex, question: { type: 'text', title: '請填 2', correctValue: '2', kind: 'instruction' },
  })) } });
  const { rerender } = render(panel(48));
  click('生成檢核題');
  const [first, second] = await screen.findAllByRole('checkbox');
  fireEvent.click(first);
  fireEvent.click(second);
  rerender(panel(49));
  click(/套用選中的 2 題/);
  expect(apply).not.toHaveBeenCalled();
  fireEvent.click(second);
  expect((second as HTMLInputElement).disabled).toBe(true);
  click(/套用選中的 1 題/);
  expect(apply.mock.calls[0][0]).toHaveLength(50);
  rerender(panel(50));
  expect((screen.getByRole('button', { name: '生成檢核題' }) as HTMLButtonElement).disabled).toBe(true);
  expect(screen.getByText(/已達 50 題/)).toBeTruthy();
  client.clear();
});

it('inserts two checks at 48, preserves numbering and prevents repeat application', async () => {
  const client = new QueryClient();
  const apply = vi.fn();
  const questions = Array.from({ length: 48 }, (_, sortOrder) => ({
    type: 'text' as const, title: 'Q' + (sortOrder + 1), isRequired: true, sortOrder,
  }));
  vi.mocked(api.get).mockResolvedValueOnce({ data: { checks: [5, 40].map(insertAfterIndex => ({
    insertAfterIndex, question: { type: 'single_choice', title: '情境' + insertAfterIndex,
      correctValue: '二樓', kind: 'situational', options: [{ label: '一樓' }, { label: '二樓' }] },
  })) } });
  render(<QueryClientProvider client={client}>
    <AntiCheatPanel surveyId="s" model={m47} onModelChange={vi.fn()} persistModel
      questions={questions} onApplyChecks={apply} />
  </QueryClientProvider>);
  click('生成檢核題');
  for (const check of await screen.findAllByRole('checkbox')) fireEvent.click(check);
  click(/套用選中的 2 題/);
  expect(apply).toHaveBeenCalledOnce();
  const [next] = apply.mock.calls[0];
  expect(next).toHaveLength(50);
  expect(next[5]).toMatchObject({ title: '情境5', sortOrder: 5, config: { isAttentionCheck: true, correctValue: '二樓' } });
  expect(next[41]).toMatchObject({ title: '情境40', sortOrder: 41 });
  expect(next[49].title).toBe('Q48');
  expect(screen.queryByRole('button', { name: /套用選中的/ })).toBeNull();
  client.clear();
});

it('shows automatic fallback while keeping the selected review model', async () => {
  const client = new QueryClient();
  const change = vi.fn();
  vi.mocked(api.get).mockResolvedValueOnce({ data: { model: m45, requestedModel: m47,
    checks: [{ insertAfterIndex: 1, question: { type: 'text', title: '請填 2', correctValue: '2', kind: 'instruction' } }],
  } });
  render(<QueryClientProvider client={client}>
    <AntiCheatPanel surveyId="s" model={m47} onModelChange={change} persistModel questions={[]} onApplyChecks={vi.fn()} />
  </QueryClientProvider>);
  click('生成檢核題');
  await screen.findByText(/已自動切換至免費 GLM-4.5-Flash/);
  expect(change).not.toHaveBeenCalled();
  expect((screen.getByRole('combobox', { name: '審核模型' }) as HTMLSelectElement).value).toBe(m47);
  client.clear();
});

it.each(INDUSTRIES)('applies five independent questions from $name and protects cancelled replacements', industry => {
  const apply = vi.fn().mockReturnValueOnce(false);
  render(<IndustryTemplates onApply={apply}/>);
  click(/企業問卷範本庫/);
  click(industry.name);
  fireEvent.change(screen.getByPlaceholderText(/晨光咖啡/), { target: { value: '  山海  ' } });
  click('套用 5 題');
  click('套用 5 題');
  const [first, second] = apply.mock.calls.map(call => call[0]);
  expect(first.title).toBe('山海｜' + industry.title);
  expect(first.questions.map((q: { title: string }) => q.title)).toEqual(industry.rows.map(r => r[0]));
  expect(first.questions[4].isRequired).toBe(false);
  expect(first.questions[0].options[0].id).not.toBe(second.questions[0].options[0].id);
  expect(api.post).not.toHaveBeenCalled();
});

it('prepares an editable five-question industry brief and waits for explicit generation', async () => {
  const apply = vi.fn();
  vi.mocked(api.get).mockResolvedValue({data:null});
  vi.mocked(api.post).mockResolvedValue({data:{model:m45,title:'健身回饋',questions:[{type:'text',title:'教練的說明清楚嗎？'}]}});
  render(<QueryClientProvider client={new QueryClient()}><IndustryTemplates onApply={apply}/></QueryClientProvider>);
  click(/企業問卷範本庫/);
  click('健身');
  click('用 AI 客製化');
  choose('草稿模型',m45);
  expect(api.post).not.toHaveBeenCalled();
  click('產生草稿');
  await screen.findByText('草稿由 GLM-4.5-Flash 生成');
  expect(api.post).toHaveBeenCalledWith('/ai/generate-questions',expect.objectContaining({
    model:m45,questionCount:5,targetAudience:'剛完成團體課程的學員',purpose:expect.stringContaining('課程的強度')
  }),expect.anything());
  expect(apply).not.toHaveBeenCalled();
});

it('loads local checks without changing the saved review model or auto-applying', async () => {
  const client = new QueryClient();
  const apply = vi.fn();
  const change = vi.fn();
  vi.mocked(api.get).mockResolvedValueOnce({ data: { model: 'local-checks',
    checks: [{ insertAfterIndex: 1, question: { type: 'single_choice', title: '活動通知', correctValue: '二樓',
      kind: 'situational', options: [{label: '一樓'}, {label:'二樓'}] } }],
  } });
  render(<QueryClientProvider client={client}>
    <AntiCheatPanel surveyId="example" model={m47} onModelChange={change} persistModel questions={[]} onApplyChecks={apply} />
  </QueryClientProvider>);
  click('本地題庫');
  await screen.findByText(/未傳送至外部 AI/);
  expect(api.get).toHaveBeenCalledWith('/surveys/example/ai-design/anti-cheat', expect.objectContaining({params:{source:'local'}}));
  expect(change).not.toHaveBeenCalled();
  expect(apply).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('checkbox'));
  click(/套用選中的 1 題/);
  expect(apply.mock.calls[0][0][0]).toMatchObject({isRequired:true,config:{correctValue:'二樓',isAttentionCheck:true}});
  client.clear();
});

it('only applies the recommended check model on request',async()=>{
  const change=vi.fn();
  vi.mocked(api.get).mockImplementation(async path=>({data:path==='/ai/task-models'?{check:m45}:null}) as never);
  render(<QueryClientProvider client={new QueryClient()}>
    <AntiCheatPanel surveyId="s" model={m47} onModelChange={change} persistModel questions={[]} onApplyChecks={vi.fn()}/>
  </QueryClientProvider>);
  expect(change).not.toHaveBeenCalled();
  click('套用檢核題推薦模型');
  expect(await screen.findByText(/已選用檢核題推薦模型 GLM-4.5-Flash/)).toBeTruthy();
  expect(change).toHaveBeenCalledWith(m45);
});

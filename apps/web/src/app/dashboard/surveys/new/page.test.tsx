import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { api } from '@/lib/api';
import SurveyDetailPage from '../[id]/page';
import NewSurveyPage from './page';

const { push, prepareSave, saved } = vi.hoisted(() => ({
  push: vi.fn(), prepareSave: vi.fn(async () => ({})), saved: vi.fn(),
}));
const router = { push };
vi.mock('next/navigation', () => ({
  useRouter: () => router, useParams: () => ({ id: 'created' }), useSearchParams: () => new URLSearchParams(),
}));
vi.mock('@/lib/api', () => ({ api: { get: vi.fn(), post: vi.fn() } }));
vi.mock('@/hooks/use-editor-recovery', () => ({
  useEditorRecovery: () => ({ prepareSave, saved, failed: vi.fn() }),
}));
vi.mock('@/components/survey-editor/survey-preview-player', () => ({ SurveyPreviewPlayer: () => null }));

afterEach(() => {
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

function openSurvey(mode: 'mutual' | 'external') {
  vi.mocked(api.get).mockResolvedValue({ data: null });
  vi.mocked(api.post).mockImplementation(async url => ({
    data: url === '/surveys/pricing-advice'
      ? { totalSeconds: 60, suggestedRange: { economical: 5, fair: 10, fast: 15 } }
      : { id: 'created' },
  }));
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={client}><NewSurveyPage /></QueryClientProvider>);
  fireEvent.click(screen.getByText(mode === 'mutual' ? '互惠（兩人互填）' : '外部問卷連結'));
  return screen.getByLabelText(mode === 'mutual' ? '外部問卷連結' : '外部問卷網址');
}

async function save() {
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: '儲存草稿' })); });
}

it('saves a mutual external link without validating or sending the blank starter question', async () => {
  const input = openSurvey('mutual');
  fireEvent.change(input, { target: { value: 'https://example.test/form' } });
  await save();
  expect(api.post).toHaveBeenCalledWith('/surveys', expect.objectContaining({
    type: 'mutual', externalUrl: 'https://example.test/form', questions: [], estimatedMinutes: undefined,
  }));
  expect(saved).toHaveBeenCalledOnce();
  expect(push).toHaveBeenCalledWith('/dashboard/surveys/created');
});

it('does not consume a draft if the required external link is missing', async () => {
  openSurvey('external');
  await save();
  expect(prepareSave).not.toHaveBeenCalled();
  expect(saved).not.toHaveBeenCalled();
  expect(push).not.toHaveBeenCalled();
});

it('keeps the internal questions when the author cancels an external save and removes the link', async () => {
  const input = openSurvey('mutual');
  fireEvent.change(screen.getByPlaceholderText('題目文字'), { target: { value: '目前的題目' } });
  fireEvent.change(input, { target: { value: 'https://example.test/form' } });
  expect(screen.queryByPlaceholderText('題目文字')).toBeNull();
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
  await save();
  expect(confirm).toHaveBeenCalledOnce();
  expect(prepareSave).not.toHaveBeenCalled();
  fireEvent.change(input, { target: { value: '' } });
  expect(screen.getByDisplayValue('目前的題目')).toBeTruthy();
  await save();
  expect(prepareSave).not.toHaveBeenCalled(); // Internal choices still need labels.
});

it('accepts a valid standard link and retains its external duration', async () => {
  const input = openSurvey('external');
  fireEvent.change(input, { target: { value: 'https://example.test/form' } });
  fireEvent.change(screen.getByLabelText('預估填寫分鐘'), { target: { value: '15' } });
  await save();
  expect(api.post).toHaveBeenCalledWith('/surveys', expect.objectContaining({
    type: 'standard', externalUrl: 'https://example.test/form', estimatedMinutes: 15, questions: [],
  }));
});

it('keeps a malformed mutual link editable without saving', async () => {
  const input = openSurvey('mutual');
  fireEvent.change(input, { target: { value: 'https://' } });
  await save();
  expect(screen.getByText(/請輸入有效的外部問卷網址/)).toBeTruthy();
  expect(prepareSave).not.toHaveBeenCalled();
});

it.each(['mutual', 'standard'])('can confirm publishing an external %s draft with no internal questions', async type => {
  const draft = {
    id: 'created', status: 'draft', title: '連結問卷', type, externalUrl: 'https://example.test/form',
    questions: [], rewardPoints: 0, targetCount: 100, rewardMode: 'fixed',
  };
  vi.mocked(api.get).mockImplementation(async url => ({ data: url === '/surveys/created' ? draft : null }));
  vi.mocked(api.post).mockResolvedValue({ data: {} });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={client}><SurveyDetailPage /></QueryClientProvider>);
  fireEvent.click(await screen.findByRole('button', { name: '發布' }));
  const confirm = await screen.findByRole('button', { name: '確認發布' });
  expect((confirm as HTMLButtonElement).disabled).toBe(false);
  await act(async () => { fireEvent.click(confirm); });
  expect(api.post).toHaveBeenCalledWith('/surveys/created/publish');
});

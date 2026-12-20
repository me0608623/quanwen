import { render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { setToken, removeToken } from '@/lib/token';
import PublicSurveyPage from './page';

const { replace, details } = vi.hoisted(() => ({ replace: vi.fn(), details: vi.fn() }));
vi.mock('next/navigation', () => ({ useParams: () => ({ id: 'example' }), useRouter: () => ({ replace }) }));
vi.mock('@/hooks/use-responses', () => ({ usePublicLinkSurvey: details, useSubmitPublicResponse: () => ({}) }));
vi.mock('@/components/survey-editor/SurveyRendererSurveyJS', () => ({ SurveyRendererSurveyJS: () => <p>問卷題目</p> }));
vi.mock('@/components/survey-glass/sidebar-nav', () => ({ SidebarNav: () => null }));

afterEach(() => {
  removeToken();
  localStorage.clear();
  vi.clearAllMocks();
});

it('redirects a signed-in visitor before creating a guest timer or guest identity', () => {
  setToken('session', 'one');
  render(<PublicSurveyPage />);
  expect(replace).toHaveBeenCalledWith('/tasks/example');
  expect(details).not.toHaveBeenCalled();
  expect(localStorage.getItem('quanwen_anon_token_v1')).toBeNull();
});

it.each([0, 10])('keeps the anonymous form available and explains member-only rewards (%d)', rewardPoints => {
  details.mockReturnValue({ data: { questions: [], title: '測試', rewardPoints } });
  render(<PublicSurveyPage />);
  expect(replace).not.toHaveBeenCalled();
  expect(screen.getByText('問卷題目')).toBeTruthy();
  const login = screen.queryByRole('link', { name: '登入後填答' });
  if (rewardPoints) expect(login?.getAttribute('href')).toBe('/auth/login?redirect=%2Ftasks%2Fexample');
  else expect(login).toBeNull();
});

it('offers guests the external questionnaire instead of an empty local form', () => {
  const externalUrl = 'https://forms.example.test/survey?id=123#start';
  details.mockReturnValue({ data: {
    title: '校園調查', description: '請依實際情況填答', questions: [], externalUrl, estimatedMinutes: 4, rewardPoints: 10,
  } });
  render(<PublicSurveyPage />);
  const link = screen.getByRole('link', { name: '前往填寫問卷' });
  expect(link.getAttribute('href')).toBe(externalUrl);
  expect(link.getAttribute('target')).toBe('_blank');
  expect(link.getAttribute('rel')).toContain('noreferrer');
  expect(screen.getByText(/forms\.example\.test/)).toBeTruthy();
  expect(screen.getByText(/約 4 分鐘/)).toBeTruthy();
  expect(screen.queryByText('0 題')).toBeNull();
  expect(screen.queryByText('問卷題目')).toBeNull();
  expect(screen.queryByText('登入後填答')).toBeNull();
});

it('does not expose an invalid external link or offer local submission as a fallback', () => {
  details.mockReturnValue({ data: { title: '外部問卷', questions: [], externalUrl: 'file:///invalid' } });
  render(<PublicSurveyPage />);
  expect(screen.getByRole('alert').textContent).toContain('外部問卷連結無效');
  expect(screen.queryByRole('link', { name: '前往填寫問卷' })).toBeNull();
  expect(screen.queryByText('問卷題目')).toBeNull();
});

it('keeps the sign-in requirement for external lottery questionnaires', () => {
  details.mockReturnValue({ data: {
    title: '抽獎問卷', questions: [], externalUrl: 'https://forms.example.test/', rewardMode: 'lottery',
  } });
  render(<PublicSurveyPage />);
  expect(screen.getByRole('link', { name: '登入後參與抽獎' })).toBeTruthy();
  expect(screen.queryByRole('link', { name: '前往填寫問卷' })).toBeNull();
});

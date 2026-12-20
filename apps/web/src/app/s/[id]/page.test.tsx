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

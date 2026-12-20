import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { api } from '@/lib/api';
import { getToken, removeToken, setToken, TOKEN_KEY } from '@/lib/token';
import { useChangeEmail, useLogin, useLogout, useRefreshToken } from './use-auth';

const push = vi.hoisted(() => vi.fn());
vi.mock('next/navigation', () => ({ useRouter: () => ({ push }) }));
vi.mock('@/lib/api', () => ({ api: { post: vi.fn() } }));

afterEach(() => {
  removeToken();
  vi.resetAllMocks();
});

it.each([
  ['refresh', 'logout'], ['refresh', 'switch'], ['refresh', 'unchanged'],
  ['email', 'logout'], ['email', 'switch'], ['email', 'unchanged'],
] as const)('applies %s results only to the original session (%s)', async (action, mode) => {
  const client = new QueryClient();
  const { result, unmount } = renderHook(() => ({
    refresh: useRefreshToken(), email: useChangeEmail(), logout: useLogout(), login: useLogin(),
  }), {
    wrapper: ({ children }: { children: ReactNode }) =>
      <QueryClientProvider client={client}>{children}</QueryClientProvider>,
  });
  const original = { id: 'original', role: 'respondent' };
  const next = { id: 'next', role: 'surveyor' };
  const run = () => action === 'refresh'
    ? result.current.refresh.mutateAsync()
    : result.current.email.mutateAsync('changed@example.test');

  setToken('original-session');
  client.setQueryData(['auth', 'me'], original);
  vi.mocked(api.post).mockImplementationOnce(async () => {
    if (mode !== 'unchanged') result.current.logout();
    if (mode === 'switch') {
      vi.mocked(api.post).mockResolvedValueOnce({ data: { user: next, token: 'next-session' } });
      await result.current.login.mutateAsync({ email: 'next@example.test', password: 'test-only' });
    }
    return { data: { token: 'updated-session', user: { ...original, email: 'changed@example.test' } } };
  });
  await act(async () => { await run(); });
  const expected = mode === 'logout' ? null : mode === 'switch' ? 'next-session' : 'updated-session';
  expect(getToken()).toBe(expected);
  if (expected) expect(document.cookie).toContain(`${TOKEN_KEY}=${expected}`);
  else expect(document.cookie).not.toContain(`${TOKEN_KEY}=`);
  const me = client.getQueryData(['auth', 'me']);
  if (mode === 'logout') expect(me).toBeUndefined();
  if (mode === 'switch') expect(me).toEqual(next);
  if (mode === 'unchanged' && action === 'email') expect(me).toMatchObject({ email: 'changed@example.test' });
  unmount();
  client.clear();
});

it.each([
  ['respondent', '/admin/responses', '/dashboard'],
  ['surveyor', '/admin?tab=responses', '/dashboard'],
  ['admin', '/admin/responses', '/admin/responses'],
  ['respondent', '/tasks/test', '/tasks/test'],
])('routes %s from %s to %s after switching accounts', async (role, destination, expected) => {
  const client = new QueryClient();
  const { result, unmount } = renderHook(() => useLogin(destination), {
    wrapper: ({ children }: { children: ReactNode }) =>
      <QueryClientProvider client={client}>{children}</QueryClientProvider>,
  });
  vi.mocked(api.post).mockResolvedValueOnce({ data: { user: { id: 'next', role }, token: 'session' } });
  await act(async () => { await result.current.mutateAsync({ email: 'demo@example.test', password: 'test-only' }); });
  expect(push).toHaveBeenCalledWith(expected);
  unmount();
  client.clear();
});

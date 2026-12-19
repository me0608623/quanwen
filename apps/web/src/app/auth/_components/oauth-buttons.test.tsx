import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { OAuthButtons } from './oauth-buttons';

const { start, list, retry } = vi.hoisted(() => ({ start: vi.fn(), list: vi.fn(), retry: vi.fn() }));
vi.mock('@/hooks/use-oauth-providers', () => ({ useOAuthProviders: list }));
vi.mock('@/lib/oauth', () => ({
  startOAuth: start,
  providerLabels: { google: 'Google', line: 'LINE', apple: 'Apple' },
  visibleProviders: ['google', 'line', 'apple'],
}));
beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_OAUTH_PREVIEW', '1');
  list.mockReturnValue({ data: ['google', 'line', 'apple'] });
});
afterEach(() => { cleanup(); vi.unstubAllEnvs(); vi.clearAllMocks(); });

it.each([['Google', 'google'], ['LINE', 'line'], ['Apple', 'apple']])('starts %s and handles a rejected start', async (label, key) => {
  start.mockRejectedValueOnce(new Error('unavailable'));
  render(<OAuthButtons intent="login" redirect="/shop" />);
  const button = screen.getByRole('button', { name: `使用 ${label} 登入` });
  fireEvent.click(button);
  expect(start).toHaveBeenCalledWith(key, 'login', '/shop');
  expect((await screen.findByRole('alert')).textContent).toContain('請重試');
  expect(button.hasAttribute('disabled')).toBe(false);
});

it('disables unconfigured providers in preview without starting a redirect', () => {
  list.mockReturnValue({ data: [] });
  render(<OAuthButtons intent="register" />);
  const buttons = screen.getAllByRole('button');
  expect(buttons).toHaveLength(3);
  buttons.forEach(button => { expect(button.hasAttribute('disabled')).toBe(true); fireEvent.click(button); });
  expect(start).not.toHaveBeenCalled();
  expect(screen.getByRole('status').textContent).toContain('請使用電子郵件');
});

it('omits unavailable providers outside preview and supports retry', () => {
  vi.stubEnv('NEXT_PUBLIC_OAUTH_PREVIEW', '0');
  list.mockReturnValue({ isError: true, refetch: retry });
  const { rerender } = render(<OAuthButtons intent="login" />);
  fireEvent.click(screen.getByRole('button', { name: '重試' }));
  expect(retry).toHaveBeenCalledOnce();
  list.mockReturnValue({ data: ['apple'] });
  rerender(<OAuthButtons intent="login" />);
  expect(screen.getByRole('button').textContent).toBe('使用 Apple 登入');
});

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { api } from '@/lib/api';
import { nearbyPosition, rememberPosition } from '@/lib/nearby';
import { removeToken, SESSION_OWNER, setToken, TOKEN_KEY } from '@/lib/token';
import { Nearby } from './geo';

afterEach(() => {
  vi.unstubAllGlobals();
  removeToken();
});

const position = () => ({ lat: 24, lng: 120, accuracy: 10, at: Date.now() });

// Inspect the final request headers locally, without sending coordinates.
async function hasPosition(url = '/tasks') {
  const response = await api.get(url, {
    adapter: async config => ({
      config, data: config.headers.has('x-qw-position'), status: 200, statusText: 'OK', headers: {},
    }),
  });
  return response.data;
}

it.each(['login', 'other tab', 'logout', 'refresh'])('scopes nearby requests to the consenting account during %s', async mode => {
  setToken('first-session', 'first');
  rememberPosition(position());
  expect(await hasPosition()).toBe(true);
  expect(await hasPosition('/auth/me')).toBe(false);

  if (mode === 'login') setToken('next-session', 'next');
  if (mode === 'other tab') {
    localStorage.setItem(TOKEN_KEY, 'next-session');
    localStorage.setItem(SESSION_OWNER, 'next');
  }
  if (mode === 'logout') removeToken();
  if (mode === 'refresh') setToken('refreshed-session');
  expect(await hasPosition()).toBe(mode === 'refresh');
  expect(await hasPosition('/promotions/serve')).toBe(mode === 'refresh');
});

it.each(['disable', 'late denial', 'logout', 'switch', 'other tab', 'unchanged'])('handles a delayed location result after %s', async mode => {
  setToken('first-session', 'first');
  rememberPosition(position());
  let finish!: () => void;
  vi.stubGlobal('navigator', {
    geolocation: { getCurrentPosition: (success: PositionCallback, reject: PositionErrorCallback) => {
      finish = () => mode === 'late denial' ? reject({ code: 1 } as GeolocationPositionError)
        : success({ coords: { latitude: 25, longitude: 121, accuracy: 20 }, timestamp: Date.now() } as GeolocationPosition);
    } },
  });
  const client = new QueryClient();
  render(<QueryClientProvider client={client}><Nearby /></QueryClientProvider>);
  fireEvent.click(screen.getByRole('button', { name: '更新定位' }));
  if (mode === 'disable' || mode === 'late denial') fireEvent.click(screen.getByRole('button', { name: '關閉定位' }));
  if (mode === 'logout') removeToken();
  if (mode === 'switch') setToken('next-session', 'next');
  if (mode === 'other tab') localStorage.setItem(SESSION_OWNER, 'next');
  await act(async () => { finish(); });
  expect(await hasPosition()).toBe(mode === 'unchanged');
  expect(screen.queryByText(/無法定位/)).toBeNull();
  if (mode === 'unchanged') expect(nearbyPosition()).toMatchObject({ lat: 25, lng: 121 });
  else expect(screen.queryByRole('button', { name: '關閉定位' })).toBeNull();
  client.clear();
});

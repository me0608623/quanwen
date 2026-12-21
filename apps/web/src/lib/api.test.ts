import { afterEach, expect, it, vi } from 'vitest';
import { api } from './api';
import { getToken, removeToken, setToken, TOKEN_KEY } from './token';

afterEach(() => {
  vi.unstubAllGlobals();
  removeToken();
});

// Simulate a delayed /me response after navigation without making any network request.
function unauthorized(beforeResponse?: () => void) {
  return api.get('/auth/me', {
    adapter: async config => {
      beforeResponse?.();
      throw Object.assign(new Error('unauthorized'), { config, response: { status: 401 } });
    },
  });
}

it.each(['guest', 'previous account'])('keeps a new login after a late 401 from a %s', async origin => {
  const location = { pathname: '/dashboard', href: '/dashboard' };
  vi.stubGlobal('window', { location });
  if (origin === 'previous account') setToken('old-session');
  await expect(unauthorized(() => setToken('new-session'))).rejects.toThrow('unauthorized');
  expect(getToken()).toBe('new-session');
  expect(document.cookie).toContain(`${TOKEN_KEY}=new-session`);
  expect(location.href).toBe('/dashboard');
});

it('clears the rejected current session and redirects to login', async () => {
  const location = { pathname: '/dashboard', href: '/dashboard' };
  vi.stubGlobal('window', { location });
  setToken('current-session');
  await expect(unauthorized()).rejects.toThrow('unauthorized');
  expect(getToken()).toBeNull();
  expect(document.cookie).not.toContain(`${TOKEN_KEY}=`);
  expect(location.href).toBe('/auth/login?expired=1');
});

it.each(['switch', 'logout', 'refresh'])('checks owner before delivering a delayed draft after %s', async mode => {
  setToken('first', 'A');
  const request = api.get('/tasks/test/draft', {
    adapter: async config => {
      if (mode === 'logout') removeToken();
      else setToken('second', mode === 'switch' ? 'B' : 'A');
      return { config, data: 'private answer', status: 200, statusText: 'OK', headers: {} };
    },
  });
  if (mode === 'refresh') await expect(request).resolves.toMatchObject({ data: 'private answer' });
  else await expect(request).rejects.toThrow('Session changed');
});

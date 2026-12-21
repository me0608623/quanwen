import { useQueryClient } from '@tanstack/react-query';
import { act, renderHook } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { consumeResume, draftKey, FILL_PREFIX, guestKey, OUTBOX_PREFIX, requestResume } from '@/lib/draft-storage';
import { removeToken, SESSION_OWNER, setToken, TOKEN_KEY } from '@/lib/token';
import { Providers } from './providers';

vi.mock('@/components/welcome-modal', () => ({ WelcomeModal: () => null }));

afterEach(() => {
  removeToken();
  sessionStorage.clear();
  localStorage.clear();
});

// Dispatch to the real listener but intercept navigation in jsdom.
function deliver(event: Event) {
  const target = window;
  const replace = vi.fn();
  vi.stubGlobal('window', { localStorage, sessionStorage, location: { replace } });
  try {
    act(() => { target.dispatchEvent(event); });
  } finally {
    vi.unstubAllGlobals();
  }
  return replace;
}

it.each(['switch', 'logout', 'clear'])('keeps new shared drafts on a delayed %s event in a background tab', mode => {
  setToken('old-session', 'old');
  const { result } = renderHook(useQueryClient, { wrapper: Providers });
  const client = result.current;
  client.setQueryData(['auth', 'me'], { id: 'old' });
  const outbox = OUTBOX_PREFIX + 'new-scope';
  const transfer = guestKey('survey');
  localStorage.setItem(outbox, 'old draft');
  localStorage.setItem(transfer, 'old transfer');

  // The initiating tab clears shared storage before publishing the change.
  if (mode === 'switch') setToken('new-session', 'new');
  else if (mode === 'logout') removeToken();
  else localStorage.clear();
  expect(localStorage.getItem(outbox)).toBeNull();
  expect(localStorage.getItem(transfer)).toBeNull();
  const event = new StorageEvent('storage', {
    storageArea: localStorage,
    key: mode === 'switch' ? SESSION_OWNER : mode === 'logout' ? TOKEN_KEY : null,
    oldValue: mode === 'clear' ? null : 'old',
    newValue: mode === 'switch' ? 'new' : null,
  });
  // This tab still has its own session data. The other tab has resumed work.
  sessionStorage.setItem(draftKey('old', 'survey'), 'old editor');
  sessionStorage.setItem(FILL_PREFIX + 'survey', 'old answers');
  requestResume('survey', false);
  localStorage.setItem(outbox, 'new draft');
  localStorage.setItem(transfer, 'new transfer');

  expect(deliver(event)).toHaveBeenCalledWith(mode === 'switch' ? '/dashboard' : '/auth/login');
  expect(client.getQueryData(['auth', 'me'])).toBeUndefined();
  expect(sessionStorage.getItem(draftKey('old', 'survey'))).toBeNull();
  expect(sessionStorage.getItem(FILL_PREFIX + 'survey')).toBeNull();
  expect(consumeResume('survey', false)).toBe(false);
  expect(localStorage.getItem(outbox)).toBe('new draft');
  expect(localStorage.getItem(transfer)).toBe('new transfer');
});

it('keeps the current tab open and its answers intact on token rotation', () => {
  setToken('original', 'same');
  renderHook(useQueryClient, { wrapper: Providers });
  sessionStorage.setItem(FILL_PREFIX + 'survey', 'answers');
  setToken('refreshed');
  const event = new StorageEvent('storage', {
    storageArea: localStorage, key: TOKEN_KEY, oldValue: 'original', newValue: 'refreshed',
  });
  expect(deliver(event)).not.toHaveBeenCalled();
  expect(sessionStorage.getItem(FILL_PREFIX + 'survey')).toBe('answers');
});

it('restoring a cached page drops the old account even if the storage event was missed', () => {
  setToken('original', 'first');
  const { result } = renderHook(useQueryClient, { wrapper: Providers });
  result.current.setQueryData(['auth', 'me'], { id: 'first' });
  window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true }));
  localStorage.setItem(SESSION_OWNER, 'second');
  expect(deliver(new PageTransitionEvent('pageshow', { persisted: true }))).toHaveBeenCalledWith('/dashboard');
  expect(result.current.getQueryData(['auth', 'me'])).toBeUndefined();
});

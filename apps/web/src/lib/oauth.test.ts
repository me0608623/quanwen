import { afterEach, describe, expect, it, vi } from 'vitest';
import { completeOAuth, localDestination, startOAuth } from './oauth';

const { post, open } = vi.hoisted(() => ({ post: vi.fn(), open: vi.fn() }));
vi.mock('./api', () => ({ api: { post } }));
vi.mock('@capacitor/browser', () => ({ Browser: { open } }));

afterEach(() => {
  sessionStorage.clear();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

describe('OAuth handoff', () => {
  it.each(['//outside.example', '/\\outside.example', 'https://outside.example', '/auth/login', '/path/..//outside', 'javascript:void(0)'])('rejects unsafe return %s', path => {
    expect(localDestination(path)).toBeUndefined();
  });
  it('keeps an internal destination', () => {
    expect(localDestination('/shop?payment=points')).toBe('/shop?payment=points');
  });
  it('rejects an untrusted or mismatched provider', async () => {
    post.mockResolvedValueOnce({ data: { proof: 'f'.repeat(64), redirectUrl: 'https://access.line.me/oauth2/v2.1/authorize?state=1' } });
    await expect(startOAuth('google', 'login')).rejects.toThrow();
    expect(sessionStorage.length).toBe(0);
  });

  it.each(['login', 'register', 'bind'] as const)('completes a %s only from the initiating browser', async intent => {
    vi.stubGlobal('Capacitor', { isNativePlatform: () => true });
    const ticket = 'b'.repeat(64);
    const proof = 'a'.repeat(64);
    const redirectUrl = 'https://accounts.google.com/o/oauth2/v2/auth?state=one';
    const login = { token: 'test-login', user: { id: 'test-user', role: 'respondent' } };
    const bind = intent === 'bind';
    post.mockResolvedValueOnce({ data: { redirectUrl, proof } }).mockResolvedValueOnce({ data: bind ? { bound: 'google' } : login });
    await startOAuth('google', intent, '/shop');
    expect(open).toHaveBeenCalledWith({ url: redirectUrl, windowName: '_self' });
    const hash = '#ticket=' + ticket;
    const result = await completeOAuth(hash);
    expect(result.path).toBe(bind ? '/settings/accounts?bound=google' : '/shop');
    expect(result.login).toEqual(bind ? undefined : login);
    expect(post).toHaveBeenLastCalledWith(bind ? '/auth/oauth/complete-bind' : '/auth/oauth/complete', { ticket, proof }, expect.anything());
    await expect(completeOAuth(hash)).rejects.toThrow();
    expect(post).toHaveBeenCalledTimes(2);
  });
});

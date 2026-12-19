import { api } from './api';
import type { AuthUser } from '@/hooks/use-auth';

export const providerLabels = { google: 'Google', line: 'LINE', apple: 'Apple' } as const;
export type Provider = keyof typeof providerLabels;
const endpoints: Record<Provider, string> = {
  google: 'https://accounts.google.com/o/oauth2/v2/auth',
  line: 'https://access.line.me/oauth2/v2.1/authorize',
  apple: 'https://appleid.apple.com/auth/authorize',
};
const allowed = process.env.NEXT_PUBLIC_OAUTH_PROVIDERS?.toLowerCase().split(',').map(p => p.trim());
export const visibleProviders = (Object.keys(providerLabels) as Provider[]).filter(p => !allowed || allowed.includes(p));
const flowKey = 'quanwen.oauth';
const keyPattern = /^[a-f0-9]{64}$/;

export function localDestination(value?: string | null) {
  if (!value || !/^\/(?![\/\\])/.test(value) || /[\u0000-\u001f\\]/.test(value)) return;
  try {
    const url = new URL(value, 'https://local.invalid');
    if (url.origin === 'https://local.invalid' && !url.pathname.startsWith('//') && !url.pathname.startsWith('/auth/')) {
      return url.pathname + url.search + url.hash;
    }
  } catch { return; }
}

type Intent = 'login' | 'register' | 'bind';
type Pending = { intent: Intent; proof: string; provider: Provider; redirect?: string };
type Login = { user: AuthUser; token: string };
type Binding = { bound: Provider };

export async function startOAuth(provider: Provider, intent: Intent, redirect?: string | null) {
  const capacitor = (window as Window & { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor;
  const mobile = !!capacitor?.isNativePlatform?.();
  const { data } = await api.post<{ redirectUrl: string; proof: string }>(
    intent === 'bind' ? '/auth/oauth/bind' : '/auth/oauth/start', { provider, mobile }, { timeout: 15000 },
  );
  const url = new URL(data.redirectUrl);
  if (url.origin + url.pathname !== endpoints[provider] || url.username || url.password ||
      !keyPattern.test(data.proof) || !url.searchParams.get('state')) throw new Error('無法驗證登入來源');
  const pending: Pending = { intent, provider, proof: data.proof, redirect: localDestination(redirect) };
  sessionStorage.setItem(flowKey, JSON.stringify(pending));
  if (mobile) {
    const { Browser } = await import('@capacitor/browser');
    await Browser.open({ url: url.href, windowName: '_self' });
    return;
  }
  window.location.assign(url.href);
  return 'navigating' as const;
}

export async function completeOAuth(hash: string) {
  const ticket = new URLSearchParams(hash.slice(1)).get('ticket');
  const saved = sessionStorage.getItem(flowKey);
  if (!saved || !ticket || !keyPattern.test(ticket)) throw new Error('登入驗證已失效');
  const pending: Pending = JSON.parse(saved);
  sessionStorage.removeItem(flowKey);
  const binding = pending.intent === 'bind';
  try {
    const { data } = await api.post<Login | Binding>(binding ? '/auth/oauth/complete-bind' : '/auth/oauth/complete',
      { ticket, proof: pending.proof }, { timeout: 30000 });
    if (binding && 'bound' in data && data.bound === pending.provider) {
      return { path: `/settings/accounts?bound=${data.bound}` };
    }
    if (!binding && 'token' in data && data.token && data.user?.id) {
      return { path: localDestination(pending.redirect) ?? (data.user.role === 'admin' ? '/admin' : '/dashboard'), login: data };
    }
    throw new Error('無法驗證登入結果');
  } catch (error) {
    const conflict = (error as { response?: { status?: number } })?.response?.status === 409;
    if (binding) return { path: `/settings/accounts?error=${conflict ? 'already_bound' : 'oauth_failed'}` };
    return { path: `/auth/${pending.intent === 'register' ? 'register' : 'login'}?error=${conflict ? 'link_required' : 'oauth_failed'}` };
  }
}

'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { Link2 } from 'lucide-react';
import { GoogleLogo, LineLogo } from '@/components/icons/oauth-logos';
import { ensureClosedReady } from '@/lib/closed-ready';
import type { Account } from './account-request';
import s from './social.module.css';

const names = { google: 'Google', line: 'LINE' };
type Provider = keyof typeof names;
type LinkInfo = { provider: Provider; confirmed: boolean; lastLogin: string | null };
type Settings = { providers: Provider[]; links: LinkInfo[]; testing?: boolean };

// This only controls visibility in the current tab. Google access is checked
// by the API and LINE Developing limits authorization to channel testers.
function visibleProviders(data: Pick<Settings, 'providers' | 'testing'>) {
  if (!data.testing) return data.providers;
  const preview = new URLSearchParams(location.search).get('oauthTest');
  try {
    if (preview === '1') sessionStorage.setItem('qw_oauth_test', '1');
    if (preview === '0') sessionStorage.removeItem('qw_oauth_test');
    return sessionStorage.getItem('qw_oauth_test') === '1' ? data.providers : [];
  } catch {
    return preview === '1' ? data.providers : [];
  }
}
const base = '/api/v1/members/social/';
export function socialNotice(status: string | null) {
  switch (status) {
    case 'cancelled':
      return '已取消授權，你可以重新選擇登入方式。';
    case 'expired':
      return '授權已失效，請重新開始。';
    case 'conflict':
      return '這個登入方式已有綁定。請確認選擇的帳號，或先解除原有綁定。';
    case 'inactive':
      return '此會員暫時無法登入，請用電子郵件登入查看帳號狀態。';
    case 'verify':
      return '請確認會員信箱已驗證。試用期間 Google 登入僅限指定測試帳號。';
    case 'failed':
      return '第三方授權未完成，請再試一次或改用電子郵件。';
    default:
      return '';
  }
}

function Logo({ provider }: { provider: Provider }) {
  return (
    <span aria-hidden="true">
      {provider === 'line' ? <LineLogo size={22} className={s.line} /> : <GoogleLogo size={20} />}
    </span>
  );
}

async function change(action: 'bind' | 'unlink' | 'start', data: object) {
  if (!(await ensureClosedReady())) throw Error();
  const res = await fetch(base + action, {
    method: 'POST',
    redirect: 'error',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
    signal: AbortSignal.timeout(35000),
  });
  if (res.status === 429) return '嘗試次數過多，請稍後再試。';
  if (res.status === 403 || res.status === 400) return '請確認目前的會員密碼與信箱驗證狀態。';
  if (res.status === 401) return '登入已逾時，請重新登入。';
  if (res.status === 409) return '綁定狀態已變更，請重新整理頁面。';
  if (!res.ok) throw Error();
  if (action !== 'unlink') {
    const { redirectUrl } = await res.json();
    window.location.assign(redirectUrl);
  }
}

export function SocialButtons({ busy, onStart }: { busy: boolean; onStart: (provider: Provider) => void }) {
  const [options, set] = useState<Provider[]>([]);
  useEffect(() => {
    const controller = new AbortController();
    const signal = controller.signal;
    void ensureClosedReady()
      .then(async (ready) => {
        if (!ready || signal.aborted) return;
        const res = await fetch(base + 'providers', { cache: 'no-store', signal });
        if (res.ok) set(visibleProviders(await res.json()));
      })
      .catch(() => {});
    return () => controller.abort();
  }, []);
  if (!options.length) return null;
  return (
    <>
      <div className={s.buttons}>
        {options.map((p) => (
          <button key={p} type="button" onClick={() => onStart(p)} disabled={busy}>
            <Logo provider={p} />
            使用 {names[p]} 登入
          </button>
        ))}
      </div>
      <div className={s.divider}>或使用電子郵件</div>
    </>
  );
}

export function startSocial(provider: Provider, role: Account['role'], survey: string | null) {
  return change('start', { provider, role, survey });
}

export function SocialLinks({ user }: { user: Account }) {
  const [settings, set] = useState<Settings>();
  const [provider, choose] = useState<Provider>();
  const [busy, pending] = useState(false);
  const [notice, report] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    void fetch(base + 'links', { cache: 'no-store', signal: controller.signal, redirect: 'error' })
      .then(async (res) => {
        if (!res.ok) throw Error();
        const data: Settings = await res.json();
        if (controller.signal.aborted) return;
        set({ ...data, providers: visibleProviders(data) });
        const status = new URLSearchParams(location.search).get('social');
        if (status) {
          report(
            status === 'linked' && data.links.some((l) => l.confirmed)
              ? '已完成綁定，下次可以直接使用此方式登入。'
              : socialNotice(status),
          );
          history.replaceState(history.state, '', location.pathname);
          requestAnimationFrame(() => document.getElementById('social-links')?.focus());
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) report('無法讀取登入方式，請重新整理頁面。');
      });
    return () => controller.abort();
  }, [user.id, user.verified]);
  const linked = settings?.links.some((l) => l.provider === provider);
  async function confirm(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!provider || busy || !settings) return;
    const password = new FormData(event.currentTarget).get('password');
    pending(true);
    report('');
    try {
      const error = await change(linked ? 'unlink' : 'bind', { id: user.id, provider, password });
      if (error) return report(error);
      if (linked) {
        set({ ...settings, links: settings.links.filter((l) => l.provider !== provider) });
        report('已解除 ' + names[provider] + ' 綁定，其他裝置已登出。');
        choose(undefined);
      }
    } catch {
      report('無法確認操作結果，請重新整理頁面。');
    } finally {
      pending(false);
    }
  }
  const options = (['google', 'line'] as const).filter(
    (p) => settings?.providers.includes(p) || settings?.links.some((l) => l.provider === p),
  );
  if (!options.length && !notice) return null;
  return (
    <section className={s.links} id="social-links" tabIndex={-1} aria-labelledby="social-title">
      <h2 id="social-title">
        <Link2 size={20} />
        其他登入方式
      </h2>
      {options.length > 0 && (
        <p>
          {user.verified
            ? '綁定後可登入同一個會員帳號，保留原有的問卷與問幣。'
            : '請先驗證信箱，才能使用第三方登入。'}
        </p>
      )}
      {options.map((p) => {
        const info = settings?.links.find((l) => l.provider === p);
        const action = info ? '解除綁定' : '綁定';
        return (
          <div key={p} className={s.row}>
            <Logo provider={p} />
            <strong>{names[p]}</strong>
            <span>
              {!settings?.providers.includes(p)
                ? '暫停使用'
                : !info
                  ? '未綁定'
                  : !info.confirmed
                    ? '待驗證'
                    : '已綁定'}
            </span>
            <button
              type="button"
              aria-label={action + ' ' + names[p]}
              disabled={busy || (!info && !user.verified)}
              onClick={() => {
                choose(p);
                report('');
              }}
            >
              {action}
            </button>
          </div>
        );
      })}
      {provider && (
        <form key={provider} onSubmit={confirm}>
          <p>
            {linked
              ? '解除後將登出其他裝置。仍可使用會員信箱與密碼登入。'
              : '確認密碼後會前往 ' + names[provider] + '，請選擇你自己的帳號。'}
          </p>
          <label>
            目前的會員密碼
            <input
              aria-label="目前的會員密碼"
              type="password"
              required
              autoComplete="current-password"
              name="password"
            />
          </label>
          <button type="submit" disabled={busy}>
            {busy ? '處理中…' : (linked ? '確認解除 ' : '繼續綁定 ') + names[provider]}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              choose(undefined);
              report('');
            }}
          >
            取消
          </button>
        </form>
      )}
      <div role="status">{notice}</div>
    </section>
  );
}

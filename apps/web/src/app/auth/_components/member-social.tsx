'use client';

import { useEffect, useState, type ReactNode, type FormEvent } from 'react';
import { Link2 } from 'lucide-react';
import { GoogleLogo, LineLogo } from '@/components/icons/oauth-logos';
import { ensureClosedReady } from '@/lib/closed-ready';
import type { Account } from './account-request';
import s from './social.module.css';

const names = { google: 'Google', line: 'LINE' };
type Provider = keyof typeof names;
type LinkInfo = { provider: Provider; confirmed: boolean; lastLogin: string | null };
type Settings = { providers: Provider[]; links: LinkInfo[]; checked?: Provider; testing?: boolean };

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
    case 'checked':
      return '身分已確認。請在 5 分鐘內完成一次操作。';
    case 'cancelled':
      return '已取消授權，你可以重新選擇登入方式。';
    case 'expired':
      return '授權已失效，請重新開始。';
    case 'conflict':
      return '此信箱或登入方式已有人使用。請用原帳號登入，再到個人資料綁定，或確認你選擇的帳號。';
    case 'appealed':
      return '已送出人工複核申請，請等候審核。';
    case 'inactive':
      return '此會員已停用，請用原登入方式確認身分並申請人工複核。';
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

async function change(action: 'bind' | 'unlink' | 'start' | 'recheck', data: object, passwordless = false) {
  if (!(await ensureClosedReady())) throw Error();
  const res = await fetch(base + action, {
    method: 'POST',
    redirect: 'error',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
    signal: AbortSignal.timeout(35000),
  });
  if (res.status === 429) return '嘗試次數過多，請稍後再試。';
  if (res.status === 403 || res.status === 400)
    return passwordless
      ? '請重新整理，使用要保留的登入方式再次確認身分。'
      : '請確認目前的會員密碼與信箱驗證狀態。';
  if (res.status === 401) return '登入已逾時，請重新登入。';
  if (res.status === 409) return '綁定狀態已變更，請重新整理頁面。';
  if (!res.ok) throw Error();
  if (action !== 'unlink') {
    const { redirectUrl } = await res.json();
    window.location.assign(redirectUrl);
  }
}

export function SocialButtons({
  signup,
  busy,
  onStart,
  appeal,
  children,
}: {
  signup: boolean;
  busy: boolean;
  appeal: string | null;
  children: ReactNode;
  onStart: (provider: Provider, appeal?: boolean) => void;
}) {
  const [emailOpen, expand] = useState(false);
  const [options, set] = useState<Provider[]>([]);
  useEffect(() => {
    const controller = new AbortController();
    const signal = controller.signal;
    void ensureClosedReady()
      .then(async (ready) => {
        if (!ready || signal.aborted) return;
        const res = await fetch(base + 'providers', { cache: 'no-store', signal });
        if (res.ok) {
          const available = visibleProviders(await res.json());
          if (signal.aborted) return;
          const field = document.querySelector<HTMLInputElement>('#member-email');
          if (field?.value || field?.form?.contains(document.activeElement)) expand(true);
          set(available);
        }
      })
      .catch(() => {});
    return () => controller.abort();
  }, []);
  const collapse = signup && !!options.length && !emailOpen;
  return (
    <>
      {options.length > 0 && (
        <>
          {(appeal === 'google' || appeal === 'line') && options.includes(appeal) && (
            <div className={s.buttons}>
              <button type="button" disabled={busy} onClick={() => onStart(appeal, true)}>
                用 {names[appeal]} 申請人工複核
              </button>
            </div>
          )}
          <p className={s.consent}>
            首次授權即完成免密碼註冊。繼續表示你已年滿 18 歲，同意
            <a href="/terms" target="_blank" rel="noopener">
              服務條款
            </a>
            並已閱讀
            <a href="/privacy" target="_blank" rel="noopener">
              隱私權政策
            </a>
            。已有會員請先用原帳號登入，再到個人資料綁定。
          </p>
          <div className={s.buttons}>
            {options.map((p) => (
              <button key={p} type="button" onClick={() => onStart(p)} disabled={busy}>
                <Logo provider={p} />
                使用 {names[p]} {signup ? '註冊' : '登入'}
              </button>
            ))}
          </div>
          <div className={s.divider}>{collapse ? '或' : '或使用電子郵件'}</div>
          {collapse && (
            <div className={s.buttons}>
              <button type="button" disabled={busy} onClick={() => expand(true)}>
                使用電子郵件註冊
              </button>
            </div>
          )}
        </>
      )}
      {!collapse && children}
    </>
  );
}

export function startSocial(
  provider: Provider,
  role: Account['role'],
  survey: string | null,
  appeal = false,
) {
  return change('start', { provider, role, survey, consent: !appeal, appeal });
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
  async function check(provider: Provider) {
    if (busy) return;
    pending(true);
    choose(undefined);
    try {
      const issue = await change('recheck', { provider, id: user.id }, true);
      if (issue) report(issue);
    } catch {
      report('無法開始驗證，請稍後再試。');
    } finally {
      pending(false);
    }
  }
  async function confirm(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!provider || busy || !settings) return;
    const password = new FormData(event.currentTarget).get('password');
    pending(true);
    report('');
    try {
      const error = await change(
        linked ? 'unlink' : 'bind',
        { id: user.id, provider, ...(user.passwordless ? {} : { password }) },
        user.passwordless,
      );
      if (error) return report(error);
      if (linked) {
        set({
          ...settings,
          checked: undefined,
          links: settings.links.filter((l) => l.provider !== provider),
        });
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
        登入方式
      </h2>
      {options.length > 0 && (
        <p>
          {user.passwordless
            ? '綁定另一個帳號可備用。變更綁定或停用會員前，請先用要保留的登入方式再次確認身分。'
            : user.verified
              ? '綁定後可登入同一個會員帳號，保留原有的問卷與問幣。'
              : '請先驗證信箱，才能使用第三方登入。'}
        </p>
      )}
      {options.map((p) => {
        const info = settings?.links.find((l) => l.provider === p);
        const only =
          user.passwordless &&
          info &&
          !settings?.links.some(
            (l) => l.confirmed && l.provider !== p && settings.providers.includes(l.provider),
          );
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
            {user.passwordless && info?.confirmed && settings?.providers.includes(p) && (
              <button type="button" disabled={busy} onClick={() => check(p)}>
                用 {names[p]} 再次確認身分
              </button>
            )}
            {only ? (
              <span>唯一登入方式</span>
            ) : (
              <button
                type="button"
                aria-label={action + ' ' + names[p]}
                disabled={
                  busy ||
                  (!info && !settings?.providers.includes(p)) ||
                  (user.passwordless ? !settings?.checked || settings.checked === p : !info && !user.verified)
                }
                onClick={() => {
                  choose(p);
                  report('');
                }}
              >
                {action}
              </button>
            )}
          </div>
        );
      })}
      {provider && (
        <form key={provider} onSubmit={confirm}>
          <p>
            {user.passwordless
              ? linked
                ? '解除後其他裝置將登出，請使用保留的帳號登入。'
                : '將前往 ' + names[provider] + '，請選擇你自己的帳號。'
              : linked
                ? '解除後將登出其他裝置。仍可使用會員信箱與密碼登入。'
                : '確認密碼後會前往 ' + names[provider] + '，請選擇你自己的帳號。'}
          </p>
          {!user.passwordless && (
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
          )}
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

export function ContactVerification({ user }: { user: Account }) {
  const [destination, set] = useState('');
  const [busy, wait] = useState(false);
  const [notice, report] = useState('');
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const values = new FormData(event.currentTarget);
    const email = String(values.get('email') || '').trim();
    wait(true);
    report('');
    try {
      const res = await fetch(base + 'contact', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        redirect: 'error',
        signal: AbortSignal.timeout(35000),
        body: JSON.stringify({ id: user.id, ...(destination ? { code: values.get('code') } : { email }) }),
      });
      if (res.status === 202) {
        set(email);
        report('請在 30 分鐘內輸入信中的 10 碼驗證碼。');
        return;
      }
      if (res.status === 200 && destination) {
        location.reload();
        return;
      }
      report(
        res.status === 409
          ? '此信箱已使用，請改用其他信箱。'
          : res.status === 429
            ? '操作過於頻繁，請稍後再試。'
            : res.status === 400
              ? destination
                ? '驗證碼有誤或已過期，請確認或重新寄送。'
                : '請確認信箱格式。'
              : '驗證未完成，請重新整理後再試。',
      );
    } catch {
      report('連線失敗，請稍後再試。');
    } finally {
      wait(false);
    }
  }
  return (
    <form className={s.contact} onSubmit={submit}>
      <p>發布問卷、交卷或兌換前，請驗證聯絡信箱。驗證後其他裝置需重新登入。</p>
      {destination ? (
        <label>
          已寄至 {destination}
          <input
            key="code"
            name="code"
            autoComplete="one-time-code"
            aria-label="信箱驗證碼"
            required
            maxLength={10}
            placeholder="10 碼驗證碼"
          />
        </label>
      ) : (
        <label>
          聯絡信箱
          <input key="email" aria-label="聯絡信箱" type="email" name="email" required autoComplete="email" />
        </label>
      )}
      <button type="submit" disabled={busy || !user.mailReady}>
        {destination ? '確認驗證碼' : '寄送驗證碼'}
      </button>
      {destination && (
        <button
          type="button"
          disabled={busy}
          onClick={() => {
            set('');
            report('');
          }}
        >
          更換信箱或重新寄送
        </button>
      )}
      <p role="status">{user.mailReady ? notice : '目前暫停寄信，請稍後再試。'}</p>
    </form>
  );
}

'use client';

import { useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { GoogleLogo, AppleLogo, LineLogo } from '@/components/icons/oauth-logos';
import { useOAuthProviders } from '@/hooks/use-oauth-providers';
import { providerLabels, startOAuth, visibleProviders, type Provider } from '@/lib/oauth';

const icons = { google: GoogleLogo, line: LineLogo, apple: AppleLogo };
const colors = {
  google: 'border-[#747775] bg-white text-[#1f1f1f] hover:bg-slate-50',
  line: 'border-[#06c755] bg-[#06c755] text-white hover:bg-[#05b44c]',
  apple: 'border-black bg-black text-white hover:bg-neutral-800',
};

export function OAuthButtons({ intent, redirect }: { intent: 'login' | 'register'; redirect?: string | null }) {
  const { data, isError, refetch, isFetching } = useOAuthProviders();
  const [active, setActive] = useState<Provider | null>(null);
  const [message, setMessage] = useState('');
  const action = intent === 'login' ? '登入' : '註冊';
  const preview = process.env.NEXT_PUBLIC_OAUTH_PREVIEW === '1';
  const options = preview ? visibleProviders : (data ?? []);
  const unavailable = !data?.length;

  useEffect(() => {
    const reset = () => setActive(null);
    window.addEventListener('pageshow', reset);
    return () => window.removeEventListener('pageshow', reset);
  }, []);

  async function choose(p: Provider) {
    if (active || !data?.includes(p)) return;
    setActive(p);
    setMessage('');
    try {
      const navigation = await startOAuth(p, intent, redirect);
      // Native browsers open separately and may be dismissed at any time.
      if (!navigation) setActive(null);
    } catch {
      setActive(null);
      setMessage(`無法開啟 ${providerLabels[p]}，請重試或改用電子郵件。`);
    }
  }

  if (!visibleProviders.length || (!options.length && !isError)) return null;
  return (
    <div className="mb-5">
      <div role="group" aria-label={`第三方${action}`} className="grid gap-2.5">
        {options.map(p => {
          const Icon = icons[p];
          const available = data?.includes(p);
          const status = isFetching && !data ? '確認中' : isError ? '暫時無法使用' : '尚未開放';
          const label = `使用 ${providerLabels[p]} ${action}`;
          return (
            <button key={p} type="button" onClick={() => void choose(p)}
              disabled={!available || active !== null} aria-busy={active === p}
              aria-label={available ? label : `${label}，${status}`}
              className={`grid h-11 grid-cols-[24px_1fr_24px] items-center rounded-[10px] border px-3 text-sm font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-700 disabled:cursor-not-allowed ${available ? colors[p] : 'border-slate-200 bg-slate-50 text-slate-600'}`}>
              <span aria-hidden="true" className={`grid place-items-center ${!available && p === 'line' ? 'text-[#06b54c]' : ''}`}>
                <Icon size={20} />
              </span>
              <span>{active === p ? '正在開啟…' : label}</span>
              {active === p && <Loader2 aria-hidden="true" size={16} className="animate-spin" />}
              {!available && !unavailable && <span className="justify-self-end whitespace-nowrap text-[10px] font-medium">未開放</span>}
            </button>
          );
        })}
      </div>
      {isError ? (
        <p role="alert" className="mt-2 text-center text-xs text-slate-600">
          暫時無法確認第三方登入方式。
          <button type="button" onClick={() => void refetch()} disabled={isFetching} className="p-1 font-semibold text-[#126b8a] underline">重試</button>
        </p>
      ) : unavailable && (
        <p role="status" className="mt-2 text-center text-xs leading-5 text-slate-600">
          {isFetching ? '正在確認可用的登入方式…' : `預覽站尚未開放第三方${action}，請使用電子郵件。`}
        </p>
      )}
      {message && <p role="alert" className="mt-2 text-sm text-red-700">{message}</p>}
      <div className="mt-4 flex items-center gap-3 text-xs text-slate-500">
        <span className="h-px flex-1 bg-slate-200" />
        {unavailable ? '電子郵件' : '或使用電子郵件'}{action}
        <span className="h-px flex-1 bg-slate-200" />
      </div>
    </div>
  );
}

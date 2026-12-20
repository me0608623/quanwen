'use client';

import { useState, useEffect } from 'react';
import { useMutation } from '@tanstack/react-query';
import Link from 'next/link';
import { ArrowLeft, Copy, UsersRound } from 'lucide-react';
import { api } from '@/lib/api';
import { getToken } from '@/lib/token';
import { useMe } from '@/hooks/use-auth';
import { extractApiError } from '@/lib/extract-error';
import { ConsentManager } from '@/components/growth/leads';
import {
  action,
  card,
  field,
  outline,
  inviteKey,
  savedInvite,
  useGrowth,
  day,
} from '@/components/growth/common';

type Summary = {
  code: string | null;
  eligible: boolean;
  fresh: boolean;
  joined: 'waiting' | 'expired' | 'paid' | null;
  expiresAt: string;
  bonus: number;
  earned: number;
  pending: number;
  paid: number;
  recent: number;
  limit: number;
};
function device() {
  const key = 'qw:invite-browser';
  const [until, existing] = (localStorage.getItem(key) ?? '').split('|');
  if (existing && Number(until) > Date.now()) return existing;
  const id = crypto.randomUUID();
  localStorage.setItem(key, Date.now() + 30 * 86400000 + '|' + id);
  return id;
}
export default function Growth() {
  const [entry, setEntry] = useState<{ authenticated: boolean; code: string }>();
  useEffect(() => {
    const input = new URLSearchParams(window.location.search).get('invite')?.toUpperCase() ?? '';
    const code = /^[A-F0-9]{12}$/.test(input) ? input : savedInvite();
    if (code)
      try {
        localStorage.setItem(inviteKey, Date.now() + 14 * 86400000 + '|' + code);
      } catch {}
    setEntry({ authenticated: !!getToken(), code });
  }, []);
  if (!entry) return <p className="p-6">正在讀取邀請…</p>;
  return (
    <main className="mx-auto max-w-2xl space-y-5 px-4 py-8">
      {entry.authenticated ? (
        <Account initial={entry.code} />
      ) : (
        <section className={card}>
          <h1 className="text-2xl font-bold text-slate-950">好友邀你加入券問</h1>
          {entry.code && (
            <p>
              邀請碼 <strong className="select-all font-mono tracking-wider">{entry.code}</strong>
            </p>
          )}
          <p>新會員註冊後 14 天內，請在首次交卷前綁定。綁定後 30 天內完成站內有效填答，雙方各得 20 問幣。</p>
          <div className="flex gap-2">
            <Link className={action} href="/auth/register">
              建立帳號
            </Link>
            <Link className={outline} href="/auth/login?redirect=%2Fgrowth">
              登入後綁定
            </Link>
          </div>
        </section>
      )}
    </main>
  );
}
function Account({ initial }: { initial: string }) {
  const me = useMe();
  if (!me.data) return <p>{me.isError ? '請重新登入後再試。' : '讀取會員資料…'}</p>;
  return (
    <>
      <Link className="inline-flex min-h-11 items-center gap-2 text-sm text-[#126b8a]" href="/tasks">
        <ArrowLeft size={16} />
        回到可填問卷
      </Link>
      <h1 className="text-2xl font-bold text-slate-950">好友邀請與聯絡授權</h1>
      {me.data.role === 'respondent' ? (
        <Referral key={me.data.id} id={me.data.id} initial={initial} />
      ) : (
        <p>邀請獎勵限填答會員參加。</p>
      )}
      <ConsentManager id={me.data.id} />
      <Link href="/notifications#line" className={outline}>
        設定 LINE 通知
      </Link>
    </>
  );
}

function Referral({ id, initial }: { id: string; initial: string }) {
  const q = useGrowth<Summary>('invite', id);
  const [input, setInput] = useState(initial);
  const [notice, setNotice] = useState('');
  const send = useMutation({
    mutationFn: async (kind: 'invite' | 'join') => {
      setNotice('');
      await api.post('/growth/' + kind, {
        device: device(),
        ...(kind === 'join' ? { code: input.trim().toUpperCase() } : {}),
      });
      if (kind === 'join') localStorage.removeItem(inviteKey);
      await q.refetch();
      setNotice(kind === 'join' ? '已綁定，完成有效填答後會自動結算。' : '邀請碼已建立。');
    },
  });
  const r = q.data;
  if (!r)
    return (
      <section className={card}>
        {q.isError ? (
          <button className={outline} onClick={() => q.refetch()}>
            重新載入邀請資料
          </button>
        ) : (
          '讀取邀請紀錄…'
        )}
      </section>
    );
  const copy = async (value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setNotice('已複製，可分享給好友。');
    } catch {
      setNotice('無法自動複製，請選取邀請碼手動複製。');
    }
  };
  return (
    <section className={card}>
      <header className="-mx-5 -mt-5 rounded-t-2xl bg-[#104c60] p-5 text-white sm:-mx-6 sm:-mt-6 sm:p-6">
        <h2 className="flex items-center gap-2 font-medium text-sky-100">
          <UsersRound size={19} aria-hidden="true" />
          邀請好友填問卷
        </h2>
        <p className="mb-2 mt-3 text-2xl font-bold">好友首答，雙方各得 {r.bonus} 問幣</p>
        <p className="text-sky-100">
          綁定後 30 天內完成第一份站內有效問卷，通過審核後自動入帳。固定獎勵問卷須先完成獎勵發放。
        </p>
      </header>
      <div className="grid grid-cols-3 divide-x text-center">
        {[
          [r.pending, '待完成'],
          [r.paid, '邀請成功'],
          [r.earned, '累計問幣'],
        ].map(([n, label]) => (
          <div key={label}>
            <strong className="block text-xl tabular-nums text-slate-900">{n}</strong>
            {label}
          </div>
        ))}
      </div>
      {!r.eligible ? (
        <p>限定已驗證信箱、可正常接案的填答會員使用。</p>
      ) : (
        <>
          {r.code ? (
            <div className="space-y-2 rounded-xl bg-slate-50 p-4">
              <p>我的邀請碼</p>
              <p className="select-all break-all font-mono text-xl font-bold tracking-widest">{r.code}</p>
              <div className="flex flex-wrap gap-2">
                <button className={outline} onClick={() => copy(r.code!)}>
                  <Copy size={15} />
                  複製邀請碼
                </button>
                <button
                  className={action}
                  onClick={() => copy(window.location.origin + '/growth?invite=' + r.code)}
                >
                  複製邀請連結
                </button>
              </div>
            </div>
          ) : (
            <button className={action} disabled={send.isPending} onClick={() => send.mutate('invite')}>
              建立我的邀請碼
            </button>
          )}
          {r.joined ? (
            <p className="rounded-lg bg-teal-50 p-3 text-teal-900">
              {r.joined === 'paid'
                ? '好友邀請首答獎勵已入帳。'
                : r.joined === 'expired'
                  ? '邀請期限已結束。'
                  : '已綁定好友，請於 ' + day(r.expiresAt) + ' 前送出有效填答。'}
            </p>
          ) : (
            r.fresh && (
              <form
                className="space-y-2 border-t pt-4"
                onSubmit={(e) => {
                  e.preventDefault();
                  send.mutate('join');
                }}
              >
                <label className="block font-semibold">
                  好友的邀請碼
                  <input
                    className={field + ' font-mono uppercase'}
                    required
                    pattern="[0-9A-Fa-f]{12}"
                    maxLength={12}
                    placeholder="12 碼邀請碼"
                    value={input}
                    onChange={(e) => setInput(e.target.value)}
                  />
                </label>
                <button className={outline} disabled={send.isPending}>
                  綁定好友邀請碼
                </button>
              </form>
            )
          )}
        </>
      )}
      {notice && (
        <p role="status" className="text-teal-800">
          {notice}
        </p>
      )}
      {send.isError && (
        <p role="alert" className="text-red-700">
          {extractApiError(send.error, '請允許瀏覽器儲存資料或稍後再試。')}
        </p>
      )}
      <p className="text-xs leading-5 text-slate-600">
        近 30 天已使用 {r.recent} / {r.limit} 個名額。新會員須在註冊後 14
        天內、首次送出問卷前綁定。每個帳號限綁一次，不能自邀、互邀或同裝置邀請。建立或綁定時將使用隨機瀏覽器代碼防止重複領取。
      </p>
      <button className="min-h-11 font-medium text-[#126b8a]" onClick={() => q.refetch()}>
        更新獎勵進度
      </button>
    </section>
  );
}

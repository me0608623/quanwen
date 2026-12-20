'use client';
import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { MessageCircle } from 'lucide-react';
import { api } from '@/lib/api';
import { extractApiError } from '@/lib/extract-error';
import { useMe } from '@/hooks/use-auth';
import { action, outline, card, field, useGrowth } from './common';

const labels = { tasks: '新問卷', match: '互填配對', reward: '問幣入帳', coupon: '優惠券到期前 3 天' };
type Preferences = Record<keyof typeof labels, boolean>;
type Info = { available: boolean; linked: boolean; topics: Preferences; account: string | null };
export function LinePanel() {
  const { data: user } = useMe();
  const q = useGrowth<Info>('line', user?.id ?? '', !!user);
  return (
    <section className={card} id="line">
      <div className="flex items-center gap-2">
        <MessageCircle size={20} aria-hidden="true" className="text-emerald-700" />
        <h2 className="text-lg font-bold text-slate-950">LINE 通知</h2>
        <span className="ml-auto rounded-full bg-slate-100 px-3 text-xs leading-6">
          {q.isError
            ? '讀取失敗'
            : !q.data
              ? '讀取中'
              : !q.data.available
                ? '尚未開通'
                : q.data.linked
                  ? '已綁定'
                  : '未綁定'}
        </span>
      </div>
      {q.isError && (
        <button className={outline} onClick={() => q.refetch()}>
          重試
        </button>
      )}
      {q.data && (
        <LineForm
          key={user?.id + String(q.data.linked)}
          info={q.data}
          refresh={async () => {
            await q.refetch();
          }}
        />
      )}
    </section>
  );
}
function LineForm({ info, refresh }: { info: Info; refresh: () => Promise<void> }) {
  const [prefs, setPrefs] = useState(info.topics);
  const [link, setLink] = useState<{ url: string; message: string }>();
  const [pin, setPin] = useState('');
  const [status, setStatus] = useState('');
  const send = useMutation({
    mutationFn: async (kind: 'start' | 'confirm' | 'unlink' | 'preferences') => {
      setStatus('');
      const { data } = await api.post(
        '/growth/line/' + kind,
        kind === 'confirm' ? { pin, topics: prefs } : kind === 'preferences' ? prefs : {},
      );
      if (kind === 'start') {
        setLink(data);
        setPin('');
        return;
      }
      setStatus(kind === 'unlink' ? '已解除綁定' : '已儲存通知設定');
      await refresh();
    },
  });
  return (
    <>
      {!info.available && (
        <p className="rounded-lg bg-slate-50 p-3">官方帳號尚未開通通知，暫時無法發送。你仍可使用站內通知。</p>
      )}
      <p>選擇想收到的提醒。新問卷每天至多提醒一次，通知不含答案、聯絡資料或券碼。</p>
      <fieldset
        disabled={(!info.available && !info.linked) || send.isPending}
        className="grid gap-x-3 sm:grid-cols-2"
      >
        {(Object.keys(labels) as (keyof Preferences)[]).map((k) => (
          <label key={k} className="flex min-h-11 items-center gap-2">
            <input
              type="checkbox"
              className="size-4 accent-emerald-700"
              checked={prefs[k]}
              onChange={(e) => setPrefs({ ...prefs, [k]: e.target.checked })}
            />
            {labels[k]}
          </label>
        ))}
      </fieldset>
      {info.available && !info.linked && (
        <>
          <p className="text-xs leading-5">
            先將 {info.account} 加為好友。綁定後會將你的 LINE
            識別碼加密保存，僅供發送所選提醒。可隨時解除綁定。
          </p>
          <button
            className={link ? outline : action}
            disabled={send.isPending}
            onClick={() => send.mutate('start')}
          >
            {link ? '重新取得綁定訊息' : '開始綁定 LINE'}
          </button>
          {link && (
            <form
              className="space-y-3"
              onSubmit={(e) => {
                e.preventDefault();
                send.mutate('confirm');
              }}
            >
              <p>請在 10 分鐘內開啟 LINE 並送出預填的訊息，再將回覆的驗證碼填回這裡。</p>
              <a className={action} href={link.url} target="_blank" rel="noopener noreferrer">
                開啟官方帳號對話
              </a>
              <code className="block select-all break-all text-xs">{link.message}</code>
              <label className="block">
                LINE 驗證碼
                <input
                  className={field}
                  autoComplete="one-time-code"
                  inputMode="numeric"
                  required
                  pattern="[0-9]{6}"
                  maxLength={6}
                  value={pin}
                  onChange={(e) => setPin(e.target.value)}
                />
              </label>
              <button className={action} disabled={send.isPending}>
                確認綁定並儲存
              </button>
            </form>
          )}
        </>
      )}
      {info.linked && (
        <div className="flex flex-wrap gap-2">
          <button className={action} disabled={send.isPending} onClick={() => send.mutate('preferences')}>
            儲存提醒設定
          </button>
          <button className={outline} disabled={send.isPending} onClick={() => send.mutate('unlink')}>
            解除綁定
          </button>
        </div>
      )}
      {status && <p role="status">{status}</p>}
      {send.isError && (
        <p role="alert" className="text-red-700">
          {extractApiError(send.error)}
        </p>
      )}
    </>
  );
}

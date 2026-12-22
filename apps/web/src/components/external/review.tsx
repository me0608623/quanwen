'use client';
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { extractApiError } from '@/lib/extract-error';
import s from './center.module.css';
import p from '@/components/paper/workspace.module.css';

export function browserSignal(): Record<string, string> {
  try {
    const key = 'qw.external.browser';
    const old = JSON.parse(localStorage.getItem(key) ?? 'null');
    if (old?.expires > Date.now() && typeof old.browser === 'string' && /^[a-f0-9-]{36}$/i.test(old.browser))
      return { browser: old.browser };
    const browser = crypto.randomUUID();
    localStorage.setItem(key, JSON.stringify({ browser, expires: Date.now() + 86400000 }));
    return { browser };
  } catch {
    return {};
  }
}
type Case = {
  id: string;
  suffix: string;
  amount: number;
  mode: string;
  platform_review: boolean;
  approve_after: string | null;
  campaign: string;
  title: string;
  review_state: string;
  review_reason: string;
  review_at: string;
  due_at: string;
  overdue: boolean;
  appeal: string | null;
  decision: string | null;
};
export function Reviews({
  id,
  member,
  refresh,
}: {
  id?: string;
  member: string;
  refresh: () => Promise<void>;
}) {
  const q = useQuery({
    queryKey: ['external', member, 'reviews', id],
    queryFn: async ({ signal }) =>
      (await api.get<Case[]>(id ? `/external/${id}/reviews` : '/external/reviews', { signal })).data,
    refetchInterval: 60000,
    retry: 1,
  });
  const [busy, working] = useState(false),
    [error, fail] = useState(''),
    [done, set] = useState('');
  async function decide(t: Case, approve: boolean, note: string) {
    if (busy) return;
    working(true);
    fail('');
    set('');
    try {
      await api.post(`/external/${t.campaign}/reviews/${t.id}`, { approve, note });
      set(
        approve
          ? '複核通過，已更新資格或發放問幣。'
          : t.appeal
            ? '已駁回申訴。'
            : '暫不通過，保留 48 小時申訴期。',
      );
      await refresh();
    } catch (e) {
      fail(extractApiError(e, '複核失敗，請更新狀態。'));
    } finally {
      working(false);
    }
  }
  return (
    <section className={id ? s.sub : s.panel}>
      <h3>{id ? '答卷複核' : '平台複核與申訴'}</h3>
      {done && <p role="status">{done}</p>}
      {error && <p role="alert">{error}</p>}
      {q.isError ? (
        <p role="alert">無法載入案件，請更新狀態。</p>
      ) : !q.data ? (
        <p>正在取得案件…</p>
      ) : !q.data.length ? (
        <p>{id ? '尚在申訴期或等待平台複核，保留名額至處理完畢。' : '目前沒有待處理的案件。'}</p>
      ) : (
        <p className={s.hint}>
          優先顯示超時及申訴案件，每次最多 100
          件。異常訊號只供參考。請按答卷內容判斷，說明將顯示給填答者，請勿填入個資或識別碼。
        </p>
      )}
      {q.data?.map((t) => (
        <form
          key={t.id + t.review_state}
          className={s.sub}
          onSubmit={(e) => {
            e.preventDefault();
            const button = (e.nativeEvent as SubmitEvent).submitter;
            if (!(button instanceof HTMLButtonElement)) return;
            void decide(t, button.value === 'yes', String(new FormData(e.currentTarget).get('note')));
          }}
        >
          <strong>
            {t.appeal ? '申訴' : '待複核'} · {t.title} · 識別碼末六碼 {t.suffix}
          </strong>
          <p>
            {new Date(t.review_at).toLocaleString('zh-TW')} · {t.review_reason}
          </p>
          <p className={t.overdue ? 'font-semibold text-rose-800' : ''}>
            {t.overdue ? '已超時 · ' : ''}建議於{' '}
            {new Date(t.due_at).toLocaleString('zh-TW', { timeZone: 'Asia/Taipei' })}（台北）前處理。
          </p>
          <p>
            {t.mode === 'draw' ? '抽獎資格，每名' : '通過後發放'} {t.amount} 問幣
            {t.platform_review && t.approve_after
              ? ' · 平台複核，可核准時間 ' + new Date(t.approve_after).toLocaleString('zh-TW')
              : ''}
          </p>
          {t.appeal && (
            <>
              <p>原判定｜{t.decision}</p>
              <p>申訴理由｜{t.appeal}</p>
            </>
          )}
          <label>
            複核說明
            <input name="note" required minLength={3} maxLength={240} />
          </label>
          <div className={s.row}>
            <button className={p.primary} value="yes" disabled={busy}>
              通過複核
            </button>
            <button className={p.button} value="no" disabled={busy}>
              {t.appeal ? '駁回申訴' : '暫不通過'}
            </button>
          </div>
        </form>
      ))}
    </section>
  );
}

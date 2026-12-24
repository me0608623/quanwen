'use client';

import Link from 'next/link';
import { AlarmClock, ArrowRight, Clock3, ClipboardCheck, RefreshCw } from 'lucide-react';
import { DraftReminders } from './draft-reminders';
import { nearExpiry } from '@/hooks/use-draft-reminders';
import type { UnfinishedSurvey, useUnfinished } from '@/hooks/use-unfinished';
import { formatDateTime } from '@/lib/datetime';
import { requestResume } from '@/lib/draft-storage';

type ListState = ReturnType<typeof useUnfinished>;

export function timeLeft(ms: number) {
  if (ms < 60000) return '不到 1 分鐘';
  const minutes = Math.ceil(ms / 60000);
  if (minutes < 60) return minutes + ' 分鐘';
  const rest = minutes % 60;
  return Math.floor(minutes / 60) + ' 小時' + (rest ? ' ' + rest + ' 分鐘' : '');
}

function DraftRow({ item, now, guest, urgent }: { item: UnfinishedSurvey; now: number; guest: boolean; urgent: boolean }) {
  const remaining = item.expiresAt - now;
  const pct = Math.round(item.answered * 100 / item.total);
  const deadline = item.closesFirst ? '問卷截止' : '草稿到期';
  return (
    <li className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
      <div className="flex flex-col gap-5 sm:flex-row sm:items-center sm:gap-8">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-lg font-semibold leading-snug text-slate-950 [overflow-wrap:anywhere]">{item.title}</h2>
            {item.unsynced && <span className="rounded-md bg-slate-100 px-2 py-1 text-xs text-slate-700">本機草稿 · 尚未同步</span>}
            {urgent && <span className="rounded-md bg-amber-100 px-2 py-1 text-xs font-semibold text-amber-900">
              {item.closesFirst ? '即將截止' : '即將到期'}
            </span>}
          </div>
          <div className="mt-3 flex items-center justify-between gap-2 text-sm">
            <span className="text-slate-700">已答 {item.answered} / {item.total} 題{pct === 100 && ' · 尚未交卷'}</span>
            <span className="font-semibold tabular-nums text-paper-resume">{pct}%</span>
          </div>
          <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-slate-100" role="progressbar" aria-label={item.title}
            aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
            <div className="h-full rounded-full bg-paper-resume" style={{ width: pct + '%' }} />
          </div>
          <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs leading-5 text-slate-600">
            <span className="flex items-center gap-1.5">
              <Clock3 aria-hidden size={15} /> 最後儲存
              <time dateTime={new Date(item.updatedAt).toISOString()}>{formatDateTime(item.updatedAt)}</time>
            </span>
            <span className="flex items-center gap-1.5">
              <AlarmClock aria-hidden size={15} /> {deadline}
              <time dateTime={new Date(item.expiresAt).toISOString()}>{formatDateTime(item.expiresAt)}</time>
            </span>
          </div>
        </div>
        <div className="shrink-0 sm:text-center">
          <div className={'mb-2 text-sm font-medium tabular-nums ' + (urgent ? 'text-amber-800' : 'text-slate-600')}>
            還剩 {timeLeft(remaining)}
          </div>
          <Link href={(guest ? '/s/' : '/tasks/') + item.id} prefetch={false}
            onClick={e => {
              if (!e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey) requestResume(item.id, guest);
            }}
            className="flex min-h-11 items-center justify-center gap-2 rounded-xl bg-paper-resume px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-paper-resume-hover focus-visible:outline-offset-4"
            aria-label={'繼續填答「' + item.title + '」'}>
            繼續填答 <ArrowRight size={16} aria-hidden />
          </Link>
        </div>
      </div>
    </li>
  );
}

export function UnfinishedList({ state }: { state: ListState }) {
  const { items, now, guest, loading, failed, fetching, refetch, reminders } = state;
  return (
    <section aria-label="草稿清單">
      {process.env.NEXT_PUBLIC_CLOSED_BETA !== '1' && <DraftReminders state={state} />}
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-slate-600" role="status">
          {loading ? '正在載入草稿…' : failed ? '清單更新失敗' : items.length + ' 份未完成 · 依到期時間排序'}
        </p>
        <button type="button" disabled={fetching} onClick={() => void refetch()}
          className="inline-flex min-h-11 items-center gap-2 rounded-lg px-2 text-sm font-medium text-paper-resume hover:bg-paper-resume-light">
          <RefreshCw size={15} aria-hidden className={fetching ? 'animate-spin' : undefined} />
          {fetching ? '更新中' : '重新整理'}
        </button>
      </div>
      {failed && <p role="alert" className="mb-4 rounded-xl bg-rose-50 p-4 text-sm text-rose-900">無法更新草稿清單，請檢查網路後重新整理。</p>}
      {items.length > 0 ? (
        <ul className="space-y-4">
          {items.map(item => <DraftRow key={item.id} item={item} now={now} guest={guest}
            urgent={!!reminders.settings && nearExpiry(item, now, reminders.settings)} />)}
        </ul>
      ) : !loading && !failed && (
        <div className="rounded-2xl border border-dashed border-slate-300 bg-white px-5 py-12 text-center">
          <ClipboardCheck className="mx-auto text-[#126b8a]" size={32} strokeWidth={1.6} aria-hidden />
          <p className="mt-4 font-semibold text-slate-900">目前沒有未完成的問卷</p>
          <p className="mt-2 text-sm leading-6 text-slate-600">{guest
            ? '在這部裝置開始填答後，草稿會出現在這裡。'
            : '開始填答後，尚未送出的問卷會列在這裡。'}</p>
          {!guest && <Link href="/tasks" className="mt-3 inline-flex min-h-11 items-center text-sm font-semibold text-[#126b8a]">查看可填問卷</Link>}
        </div>
      )}
      <p className="mt-5 text-xs leading-6 text-slate-500">
        時間以台北時間顯示。草稿在最後儲存後保留 24 小時。問卷若提前截止或額滿，將無法續答。
        {guest && '換裝置時，請在原問卷取得續答碼，再到新裝置開啟同一份問卷並輸入。'}
      </p>
    </section>
  );
}

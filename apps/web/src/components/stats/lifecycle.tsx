'use client';

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { sessionOwner } from '@/lib/session-owner';

type Change = {
  seq: string;
  previous: string;
  status: string;
  completed: number;
  target: number;
  at: string;
};
type HistoryData = {
  changes: Change[];
  summary: { settled: boolean; charged: number; refunded: number } | null;
};
const labels: Record<string, string> = {
  draft: '草稿',
  published: '收答中',
  paused: '已暫停',
  closed: '已結案',
  pending_review: '審核中',
  rejected: '已退回',
};

export function Lifecycle({ id, status }: { id: string; status: string }) {
  const [open, setOpen] = useState(false);
  const history = useQuery({
    queryKey: ['surveys', id, 'lifecycle', status, open ? sessionOwner() : null],
    enabled: open,
    staleTime: 0,
    queryFn: async () => (await api.get<HistoryData>(`/surveys/${id}/lifecycle`)).data,
  });

  const summary = history.data?.summary;
  return (
    <details
      className="rounded-2xl border border-border bg-card p-4 text-sm"
      onToggle={(e) => setOpen(e.currentTarget.open)}
    >
      <summary className="cursor-pointer font-semibold">問卷狀態紀錄</summary>
      {open && summary && !history.isError && !history.isFetching && (
        <div className="mt-3 rounded-xl bg-muted p-3">
          <p className="font-semibold">
            {status !== 'closed' ? '問幣預算' : summary.settled ? '問幣已結算' : '問幣待結算'}
          </p>
          <p className="mt-1">
            獎勵支出含手續費 {summary.charged} 問幣 · 已退回 {summary.refunded} 問幣
          </p>
          {status === 'closed' && !summary.settled && (
            <p className="mt-1 text-xs">仍有款項待核對或審核，請稍後再查看。</p>
          )}
          <button type="button" className="mt-2 underline" onClick={() => void history.refetch()}>
            更新結算與狀態紀錄
          </button>
        </div>
      )}
      {open &&
        (history.isError ? (
          <button type="button" className="mt-3 underline" onClick={() => void history.refetch()}>
            無法載入，重新讀取
          </button>
        ) : history.isFetching ? (
          <p role="status">讀取中…</p>
        ) : !history.data?.changes?.length ? (
          <p className="mt-2">開始記錄後尚無狀態變更。</p>
        ) : (
          <>
            <p className="mt-2 text-xs text-muted-foreground">
              最近 20 次變更，依本機時間顯示。份數為變更當時的進度。
            </p>
            <ol className="mt-2 divide-y divide-border">
              {history.data.changes.map((change) => (
                <li key={change.seq} className="flex flex-wrap items-center justify-between gap-2 py-2">
                  <time dateTime={change.at} className="text-xs tabular-nums">
                    {new Date(change.at).toLocaleString('zh-TW')}
                  </time>
                  <span>
                    {labels[change.previous] ?? change.previous} → {labels[change.status] ?? change.status}
                  </span>
                  <span>
                    {change.completed} / {change.target} 份
                  </span>
                </li>
              ))}
            </ol>
          </>
        ))}
    </details>
  );
}

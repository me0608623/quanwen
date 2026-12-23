'use client';
import { useEffect } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { previewClient } from '@/lib/preview-ready';
import { sessionOwner } from '@/lib/session-owner';

type Job = {
  id?: string;
  state: 'idle' | 'queued' | 'retry' | 'running' | 'done' | 'failed';
  attempt?: number;
  updated_at?: string;
  local?: boolean;
};
const pending = (row?: Job) => !!row && ['queued', 'running', 'retry'].includes(row.state);
export function ReportProgress({ kind, subject }: { kind: 'survey' | 'external'; subject: string }) {
  const cache = useQueryClient();
  const enabled = previewClient();
  const query = useQuery({
    queryKey: ['report-progress', sessionOwner(), kind, subject],
    enabled,
    retry: 1,
    queryFn: async ({ signal }) =>
      (await api.get<Job>('/ai/report-jobs', { params: { kind, subject }, signal })).data,
    refetchInterval: (q) => (pending(q.state.data) ? 6000 : false),
  });
  const { refetch, data } = query;
  const basic = kind === 'survey' && data?.state === 'done' && data.local;
  const summary = useQuery({
    queryKey: ['local-summary', sessionOwner(), subject, data?.id],
    enabled: enabled && !!basic && !!data?.id,
    retry: 1,
    queryFn: async ({ signal }) =>
      (
        await api.get<{ result: { summary: string; keyFindings: string[] } }>('/ai/report-jobs', {
          params: { id: data!.id },
          signal,
        })
      ).data.result,
  });
  useEffect(() => {
    if (!enabled) return;
    const refresh = () => void refetch();
    window.addEventListener('qw-report-state', refresh);
    return () => window.removeEventListener('qw-report-state', refresh);
  }, [enabled, refetch]);
  useEffect(() => {
    if (data?.state !== 'done') return;
    const keys =
      kind === 'survey'
        ? [
            ['surveys', subject, 'ai-history'],
            ['surveys', subject, 'ai-insights-saved'],
          ]
        : [['external-history', '/external/' + subject]];
    keys.forEach((queryKey) => void cache.invalidateQueries({ queryKey }));
  }, [cache, kind, subject, data?.id, data?.state]);
  if (!enabled) return null;
  if (query.isError)
    return (
      <button type="button" className="min-h-11 text-sm" onClick={() => void refetch()}>
        重新確認背景進度
      </button>
    );
  if (!data || data.state === 'idle')
    return <p className="py-2 text-xs text-slate-600">送出分析後可關閉分頁，完成時會收到站內通知。</p>;
  const busy = pending(data);
  const title =
    data.state === 'queued'
      ? '已排隊'
      : data.state === 'retry'
        ? '稍後自動重試'
        : data.state === 'running'
          ? data.attempt === 2
            ? '正在重試'
            : '正在分析'
          : data.state === 'failed'
            ? '未完成，請檢查資料版本及額度'
            : data.local
              ? '本地摘要已完成，未扣額度'
              : '報告已完成';
  return (
    <div
      role="status"
      className="my-2 rounded-md border border-[#d1dedb] bg-[#f2f7f5] px-3 py-2 text-sm leading-6 text-[#294c48]"
    >
      <strong>最近一次背景分析 · {title}</strong>
      {busy ? (
        <>
          <progress aria-label="背景分析進度" className="block h-1 w-full accent-teal-700 my-1" />
          可關閉頁面，完成時會收到站內通知。
        </>
      ) : (
        <div className="text-xs">
          {data.updated_at && new Date(data.updated_at).toLocaleString('zh-TW')}
          {data.state === 'done' && !basic && ' · 可從歷史版本查看已儲存的報告'}
        </div>
      )}
      {basic && (
        <details className="mt-1 break-words">
          <summary className="cursor-pointer py-2">查看本次摘要（保留 24 小時）</summary>
          {summary.isError ? (
            <button type="button" onClick={() => void summary.refetch()}>
              重新載入摘要
            </button>
          ) : (
            <>
              <p>{summary.data?.summary}</p>
              <ul className="list-disc pl-5">
                {summary.data?.keyFindings?.map((s, i) => (
                  <li key={i}>{s}</li>
                ))}
              </ul>
            </>
          )}
        </details>
      )}
    </div>
  );
}

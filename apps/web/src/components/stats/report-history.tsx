'use client';

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { History } from 'lucide-react';
import { api } from '@/lib/api';
import { modelLabel, type SurveyModel } from '@/lib/survey-models';
import type { ReportType, SurveyAiInsights } from '@/hooks/use-surveys';
import { AiReportExport } from './ai-report-export';
import { ReportProgress } from './report-progress';

type Page = { more: boolean; items: { id: string; report: SurveyAiInsights }[] };
type Options = { surveyId: string; surveyTitle: string; reportType: ReportType; model: SurveyModel };

export function ReportHistory({ surveyId, surveyTitle, reportType, model }: Options) {
  const [open, setOpen] = useState(false);
  const [page, setPage] = useState(0);
  const query = useQuery({
    queryKey: ['surveys', surveyId, 'ai-history', reportType, model, page],
    enabled: open,
    queryFn: async ({ signal }) =>
      (
        await api.get<Page>('/ai/analyze-responses/history', {
          params: { surveyId, reportType, model, page },
          signal,
        })
      ).data,
    retry: 1,
  });
  const nav = 'min-h-11 px-2 font-medium text-[#126b8a] disabled:text-slate-400';
  return (
    <div className="mb-3 rounded-lg border border-slate-200 bg-white/80 px-3 text-sm text-slate-700">
      <ReportProgress kind="survey" subject={surveyId} download={report=><AiReportExport insights={report} surveyTitle={surveyTitle}/>}/>
      <button
        type="button"
        aria-expanded={open}
        className="inline-flex min-h-11 items-center gap-2 font-medium text-[#126b8a]"
        onClick={() => {
          setOpen(!open);
          setPage(0);
        }}
      >
        <History size={16} aria-hidden="true" />
        歷史版本與下載
      </button>
      {open && (
        <div className="pb-2">
          <p className="pb-2 text-xs">依目前模型與報告類型顯示，最新版本在前。查看與下載不扣額度。</p>
          {query.fetchStatus === 'paused' ? (
            <p role="status">連線恢復後將重新讀取。</p>
          ) : query.isError ? (
            <button className={nav} type="button" onClick={() => void query.refetch()}>
              重新讀取歷史版本
            </button>
          ) : query.isFetching ? (
            <p role="status">讀取版本中…</p>
          ) : !query.data?.items.length ? (
            <p>這一頁沒有已儲存的版本。</p>
          ) : (
            query.data.items.map(({ id, report }) => (
              <details key={id + report.generatedAt} className="border-t border-slate-100">
                <summary className="cursor-pointer py-3 leading-5">
                  {new Date(report.generatedAt).toLocaleString('zh-TW')} · {report.sampleSize} 份 ·{' '}
                  {report.fallbackReason
                    ? '基本統計摘要'
                    : report.model
                      ? modelLabel(report.model)
                      : '舊版報告'}
                </summary>
                <p className="mb-2 whitespace-pre-wrap break-words">{report.summary}</p>
                <AiReportExport insights={report} surveyTitle={surveyTitle} />
              </details>
            ))
          )}
          {(page > 0 || query.data?.more) && (
            <div className="flex items-center justify-between">
              <button type="button" className={nav} disabled={!page} onClick={() => setPage(page - 1)}>
                較新版本
              </button>
              <span>第 {page + 1} 頁</span>
              <button
                type="button"
                className={nav}
                disabled={!query.data?.more || query.isFetching}
                onClick={() => setPage(page + 1)}
              >
                較舊版本
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

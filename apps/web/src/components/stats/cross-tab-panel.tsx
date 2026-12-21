'use client';

import { useState, useMemo } from 'react';
import { useCrossTab } from '@/hooks/use-analytics';
import type { CrossTabResult } from '@/hooks/use-analytics';
import { PanelSkeletonContent } from '@/components/stats/panel-skeleton';
import { EmptyCapabilityCard } from '@/components/stats/empty-capability-card';
import { percentage } from './stat-format';

const modes = ['人數', '列百分比', '欄百分比'] as const;

export function CrossTabPanel({ data }: { data: CrossTabResult }) {
  const [mode, setMode] = useState<(typeof modes)[number]>('人數');
  const rowTotals = data.matrix.map((row) => row.reduce((a, b) => a + b, 0));
  const colTotals = data.cols.map((_, j) => data.matrix.reduce((sum, row) => sum + row[j], 0));
  const total = rowTotals.reduce((a, b) => a + b, 0);
  const basis = mode === '列百分比' ? '每列合計' : mode === '欄百分比' ? '每欄合計' : '完整配對';
  return (
    <div className="min-w-0 space-y-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="min-w-0 break-words text-sm font-semibold">
          {data.questionA.title} × {data.questionB.title}
        </h3>
        {data.cramersV != null && (
          <span className="rounded bg-[#e4eff2] px-2.5 py-1 text-xs font-semibold text-[#125572]">
            Cramér&apos;s V = {data.cramersV}
          </span>
        )}
      </div>
      <p className="text-sm text-slate-600">完整配對 {total} 份，僅計入兩題都有作答的有效答卷。</p>
      {total === 0 ? (
        <p className="text-sm">尚無可比較的配對。</p>
      ) : (
        <>
          <div className="flex flex-wrap gap-1" role="group" aria-label="交叉表顯示方式">
            {modes.map((m) => (
              <button
                type="button"
                key={m}
                aria-pressed={mode === m}
                onClick={() => setMode(m)}
                className="min-h-11 rounded-lg px-3 text-sm text-slate-700 aria-pressed:bg-[#164c62] aria-pressed:text-white"
              >
                {m}
              </button>
            ))}
          </div>
          <p className="text-xs text-slate-600">
            {mode === '人數'
              ? '色條表示占全部配對的比例。'
              : '以' + basis + '為分母，無人回答時以「—」表示。'}
            合計欄與合計列皆為人數。
          </p>
          <div
            className="overflow-x-auto rounded-lg border border-stone-200"
            role="region"
            aria-label="配對資料"
            tabIndex={0}
          >
            <table className="w-full border-collapse text-center text-sm tabular-nums">
              <caption className="sr-only">題目 A 為列，題目 B 為欄，顯示{mode}</caption>
              <thead className="bg-[#f7f5ef]">
                <tr>
                  <th scope="col" className="sticky left-0 bg-[#f7f5ef] p-3 text-left">
                    A ／ B
                  </th>
                  {data.cols.map((c, j) => (
                    <th scope="col" key={j} className="min-w-20 max-w-52 break-words px-3 py-2">
                      {c}
                    </th>
                  ))}
                  <th scope="col" className="whitespace-nowrap px-3">
                    合計
                  </th>
                </tr>
              </thead>
              <tbody>
                {data.rows.map((row, i) => (
                  <tr key={i} className="border-t border-stone-200">
                    <th
                      scope="row"
                      className="sticky left-0 max-w-36 break-words bg-[#faf8f4] px-3 py-3 text-left font-medium"
                    >
                      {row}
                    </th>
                    {data.matrix[i].map((count, j) => {
                      const denominator =
                        mode === '列百分比' ? rowTotals[i] : mode === '欄百分比' ? colTotals[j] : total;
                      const ratio = denominator ? count / denominator : 0;
                      return (
                        <td key={j} className="px-2 py-3">
                          <span>{mode === '人數' ? count : percentage(count, denominator)}</span>
                          <div aria-hidden="true" className="mt-1 h-1 rounded bg-stone-100">
                            <div
                              className="h-full rounded bg-[#36748b]"
                              style={{ width: ratio * 100 + '%' }}
                            />
                          </div>
                        </td>
                      );
                    })}
                    <td className="bg-[#f7f5ef] px-2 font-semibold">{rowTotals[i]}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot className="border-t bg-[#f7f5ef] font-semibold">
                <tr>
                  <th scope="row" className="sticky left-0 bg-[#f7f5ef] p-3 text-left">
                    合計
                  </th>
                  {colTotals.map((n, i) => (
                    <td key={i}>{n}</td>
                  ))}
                  <td>{total}</td>
                </tr>
              </tfoot>
            </table>
          </div>
          <p className="text-xs leading-5 text-slate-600">
            {data.cramersV == null
              ? '至少要有兩列及兩欄各有作答，才能計算關聯強度。'
              : '關聯強度只採計有人回答的類別。數值介於 0 至 1，無法用來推論因果。'}
          </p>
        </>
      )}
    </div>
  );
}

// ─── Section wrapper for stats page ─────────────────────────────────────────

interface QuestionStat {
  questionId: string;
  title: string;
  type: string;
  totalAnswers: number;
}

export function CrossTabSection({
  questionStats,
  surveyId,
}: {
  questionStats: QuestionStat[];
  surveyId: string;
}) {
  const singleChoiceQuestions = useMemo(
    () => questionStats.filter((q) => q.type === 'single_choice'),
    [questionStats],
  );

  const [qA, setQA] = useState('');
  const [qB, setQB] = useState('');

  const { data, isLoading, error } = useCrossTab(surveyId, qA, qB, !!qA && !!qB);

  if (singleChoiceQuestions.length < 2) {
    return <EmptyCapabilityCard title="交叉分析" description="需要至少 2 題單選題才能交叉比對。" />;
  }

  return (
    <section className="min-w-0 space-y-4 rounded-lg border border-border p-4 sm:p-5">
      <h2 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">交叉分析</h2>
      <p className="text-xs text-muted-foreground">選擇兩個單選題，查看它們之間的關聯</p>

      <div className="grid min-w-0 grid-cols-1 gap-2 sm:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] sm:gap-3">
        <select
          aria-label="交叉分析題目 A"
          value={qA}
          onChange={(e) => {
            const next = e.target.value;
            setQA(next);
            if (next === qB) setQB('');
          }}
          className="min-h-10 w-full min-w-0 max-w-full truncate rounded-md border border-input bg-background px-3 py-1.5 text-sm"
        >
          <option value="">— 選擇題目 A —</option>
          {singleChoiceQuestions.map((q) => (
            <option key={q.questionId} value={q.questionId}>
              {q.title}
            </option>
          ))}
        </select>
        <span aria-hidden="true" className="hidden self-center text-sm text-muted-foreground sm:block">
          ×
        </span>
        <select
          aria-label="交叉分析題目 B"
          value={qB}
          onChange={(e) => setQB(e.target.value)}
          className="min-h-10 w-full min-w-0 max-w-full truncate rounded-md border border-input bg-background px-3 py-1.5 text-sm"
        >
          <option value="">— 選擇題目 B —</option>
          {singleChoiceQuestions
            .filter((q) => q.questionId !== qA)
            .map((q) => (
              <option key={q.questionId} value={q.questionId}>
                {q.title}
              </option>
            ))}
        </select>
      </div>

      {(!qA || !qB) && <p className="text-xs text-muted-foreground italic">請選擇兩個題目</p>}

      {isLoading && <PanelSkeletonContent rows={3} />}
      {error && <p className="text-xs text-red-600">交叉分析失敗，請稍後再試</p>}
      {data && !isLoading && <CrossTabPanel data={data} />}
    </section>
  );
}

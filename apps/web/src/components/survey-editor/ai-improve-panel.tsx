'use client';

import { modelSwitchNote, modelLabel } from '@/lib/survey-models';
import { ClipboardCheck } from 'lucide-react';
import { InlineIcon } from '@/components/icons/inline-icon';
import { useState } from 'react';
import { useAiUsage, useSurveyAiImprove } from '@/hooks/use-surveys';

export function AiImprovePanel({ surveyId }: { surveyId: string }) {
  const [enabled, setEnabled] = useState(false);
  const { data, isLoading, isFetching, error, refetch } = useSurveyAiImprove(surveyId, enabled);
  const { data: usage } = useAiUsage();

  return (
    <section className="rounded-xl border border-slate-200 bg-slate-50 p-4 sm:p-5">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <h2 className="flex items-center gap-2 text-base font-bold text-slate-900">
          <InlineIcon icon={ClipboardCheck} size={20} className="text-[#126b8a]" />
          AI 優化建議
        </h2>
        <button
          onClick={() => (enabled ? refetch() : setEnabled(true))}
          disabled={isLoading || isFetching}
          className="min-h-10 shrink-0 rounded-md bg-[#126b8a] px-3.5 py-1.5 text-xs font-bold text-white shadow-sm transition-all hover:-translate-y-0.5 hover:bg-[#0f5d78] disabled:opacity-60 disabled:hover:translate-y-0"
        >
          {isLoading || isFetching ? '分析中…' : enabled ? '重新分析' : '取得建議'}
        </button>
      </div>

      {usage && (
        <p className="mb-3 text-[11px] text-slate-500">
          {usage.tier.toUpperCase()} 方案 · 今日 AI 優化剩餘{' '}
          {Number.isFinite(usage.remaining.optimizeSurvey) ? usage.remaining.optimizeSurvey : '∞'}/
          {Number.isFinite(usage.limits.optimizeSurvey) ? usage.limits.optimizeSurvey : '∞'} 次
        </p>
      )}

      {!enabled && !data && (
        <p className="relative text-sm text-slate-600">
          分析已儲存的問卷，找出題目措辭、選項或順序可以改善的地方。
        </p>
      )}

      {(isLoading || isFetching) && (
        <div className="relative space-y-2">
          {[1, 2, 3].map((i) => (
            <div key={i} className="h-3 animate-pulse rounded bg-slate-200" style={{ width: `${100 - i * 8}%` }} />
          ))}
        </div>
      )}

      {error && <p className="relative text-sm text-red-600">AI 服務暫時無法使用</p>}

      {data && !isLoading && !isFetching && (
        <div className="relative space-y-4">
          {data.model && <p className="text-xs text-teal-800">{modelSwitchNote(data) || modelLabel(data.model)}</p>}
          {/* Score header */}
          <div className="flex items-center gap-4 rounded-lg bg-white p-4 border border-[#126b8a]/15">
            <div className="text-center">
              <div className={`text-4xl font-extrabold ${
                data.overallScore >= 80 ? 'text-green-600' :
                data.overallScore >= 60 ? 'text-amber-600' :
                'text-red-600'
              }`}>{data.overallScore}</div>
              <div className="text-[10px] uppercase tracking-wide text-slate-400">/ 100</div>
            </div>
            <div className="flex-1">
              <p className="text-xs text-slate-500">問卷整體品質</p>
              <p className="text-sm font-semibold text-slate-700">
                {data.overallScore >= 80 ? '優良，可直接上架' :
                 data.overallScore >= 60 ? '可接受，有改進空間' :
                 '需要重新檢視'}
              </p>
            </div>
          </div>

          {/* 4 columns */}
          <div className="grid gap-3 md:grid-cols-2">
            {data.strengths.length > 0 && (
              <Block label="優點" items={data.strengths} accent="green" />
            )}
            {data.missingTypes.length > 0 && (
              <Block label="建議補充" items={data.missingTypes} accent="blue" />
            )}
          </div>

          {data.weaknesses.length > 0 && (
            <div>
              <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400 mb-1.5">
                具體改進建議
              </p>
              <ul className="space-y-1.5">
                {data.weaknesses.map((w, i) => (
                  <li key={i} className="rounded bg-white p-3 border border-amber-200">
                    <div className="flex items-center gap-2">
                      <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-semibold text-amber-800">
                        {w.questionIndex === 0 ? '整體' : `Q${w.questionIndex}`}
                      </span>
                      <span className="text-sm font-semibold text-slate-800">{w.issue}</span>
                    </div>
                    <p className="mt-1 text-xs text-slate-600 leading-relaxed">→ {w.suggestion}</p>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {data.wordingTips.length > 0 && (
            <Block label="表達建議" items={data.wordingTips} accent="purple" />
          )}
        </div>
      )}
    </section>
  );
}

function Block({ label, items, accent }: {
  label: string;
  items: string[];
  accent: 'green' | 'blue' | 'purple';
}) {
  const cls = {
    green: 'border-l-green-400 bg-green-50/60',
    blue: 'border-l-[#126b8a] bg-[#126b8a]/[0.05]',
    purple: 'border-l-violet-400 bg-violet-50/60',
  }[accent];
  return (
    <div>
      <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400 mb-1.5">{label}</p>
      <ul className="space-y-1">
        {items.map((it, i) => (
          <li key={i} className={`border-l-2 ${cls} pl-2 py-1 text-xs text-slate-700 rounded-r`}>
            {it}
          </li>
        ))}
      </ul>
    </div>
  );
}

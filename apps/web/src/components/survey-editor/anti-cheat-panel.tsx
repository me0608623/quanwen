'use client';

import { CircleCheck, Flag, Info, ListPlus, Search, ShieldCheck, TriangleAlert } from 'lucide-react';
import { InlineIcon } from '@/components/icons/inline-icon';
import { api } from '@/lib/api';
import { SurveyModelSelect } from '@/components/survey-editor/survey-model-select';
import { FREE_MODEL_HINT, modelSwitchNote, MODEL_NAMES, SURVEY_MODELS, type SurveyModel } from '@/lib/survey-models';
import { MAX_SURVEY_QUESTIONS, reindexQuestions } from '@/lib/editor-order';
import { useState } from 'react';
import {
  useAntiCheatSuggestions,
  usePreReview,
  SurveyQuestion,
  AttentionCheckSuggestion,
} from '@/hooks/use-surveys';
import { Spinner } from '@/components/ui/spinner';

interface Props {
  surveyId: string;
  model: SurveyModel;
  persistModel: boolean;
  onModelChange: (model: SurveyModel) => void;
  questions: SurveyQuestion[];
  onApplyChecks: (next: SurveyQuestion[]) => void;
}

const SEVERITY_LABELS: Record<string, string> = {
  high: '高',
  medium: '中',
  low: '低',
};

export function AntiCheatPanel({ surveyId, model, onModelChange, persistModel, questions, onApplyChecks }: Props) {
  const [selected, setSelected] = useState<Set<number>>(new Set());

  const ac = useAntiCheatSuggestions(surveyId);
  const pr = usePreReview(surveyId);
  const [suggesting,setSuggesting]=useState(false);
  const [notice,setNotice]=useState('');
  const busy = ac.isPending || pr.isPending || suggesting;
  function change(next:SurveyModel) {
    setNotice('');
    ac.reset();
    pr.reset();
    setSelected(new Set());
    onModelChange(next);
  }
  async function suggest(){
    setSuggesting(true);
    try{
      const next=(await api.get('/ai/task-models',{timeout:3500})).data?.check;
      if(typeof next!=='string'||!Object.hasOwn(SURVEY_MODELS,next))throw new Error();
      if(next!==model)change(next as SurveyModel);
      setNotice('已選用檢核題推薦模型 '+SURVEY_MODELS[next as SurveyModel]+'。');
    }catch{
      setNotice('暫時無法取得推薦，保留目前選擇。');
    }finally{
      setSuggesting(false);
    }
  }
  // 生成後草稿仍可編輯，套用時以目前的題數為準。
  const remaining = Math.max(0, MAX_SURVEY_QUESTIONS - questions.length);
  const canApply = !busy && selected.size > 0 && selected.size <= remaining;

  const toggleSelect = (idx: number) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(idx)) next.delete(idx);
      else if (next.size < remaining) next.add(idx);
      return next;
    });
  };

  const applySelected = () => {
    if (!ac.data || !canApply) return;
    const checksToApply = ac.data.checks.filter((_, i) => selected.has(i));
    // 依 insertAfterIndex 由大到小套用（避免後續 index 位移）
    const sorted = [...checksToApply].sort(
      (a, b) => b.insertAfterIndex - a.insertAfterIndex,
    );
    let next = [...questions];
    for (const c of sorted) {
      const q = checkToSurveyQuestion(c);
      const insertPos = Math.min(c.insertAfterIndex, next.length);
      next = [...next.slice(0, insertPos), q, ...next.slice(insertPos)];
    }
    // 插入後同步更新跳題目標與反向題索引。
    onApplyChecks(reindexQuestions(next));
    ac.reset();
    pr.reset();
    setSelected(new Set());
  };

  return (
    <section className="rounded-xl border border-slate-200 bg-slate-50 p-4 sm:p-5">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <h2 className="flex items-center gap-2 text-base font-bold text-slate-900">
          <ShieldCheck aria-hidden="true" size={20} className="text-[#126b8a]" />
          AI 反作弊設計輔助
        </h2>
        <SurveyModelSelect
          label="審核模型"
          value={model}
          disabled={busy}
          onChange={change}
        />
        <button type="button" disabled={busy} onClick={suggest}
          className="min-h-11 text-sm font-medium text-teal-800 underline underline-offset-4 disabled:opacity-50">
          套用檢核題推薦模型
        </button>
        {notice && <p role="status" className="w-full text-xs text-teal-800">{notice}</p>}
      </div>
      <p className="mb-4 text-xs leading-relaxed text-slate-600">
        {FREE_MODEL_HINT}建議與預審會使用最近儲存的題目。
        {persistModel && '儲存後，發布掃描與填答品質分析也會使用這款模型。'}
      </p>

      {/* ─── A：加注意力檢核題 ─── */}
      <div className="relative space-y-2 mb-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm font-semibold text-slate-700"><ListPlus aria-hidden="true" size={16} strokeWidth={1.8} className="inline-block shrink-0 align-text-bottom" /> AI 加反作弊題</p>
          <div className="flex flex-wrap gap-2">
          <button type="button" disabled={busy || remaining === 0}
            onClick={() => { setSelected(new Set()); ac.mutate('local'); }}
            className="min-h-10 rounded-md border border-[#126b8a]/40 bg-white px-3 text-xs font-semibold text-[#126b8a] disabled:opacity-60">
            本地題庫
          </button>
          <button
            type="button"
            onClick={() => { setSelected(new Set()); ac.mutate(model); }}
            disabled={busy || remaining === 0}
            className="inline-flex min-h-10 shrink-0 items-center justify-center gap-1.5 rounded-md bg-[#126b8a] px-3 py-1.5 text-xs font-bold text-white shadow-sm transition-all hover:-translate-y-0.5 hover:bg-[#0f5d78] disabled:opacity-60 disabled:hover:translate-y-0"
          >
            {ac.isPending ? (
              <>
                <Spinner />
                生成中…
              </>
            ) : ac.isSuccess ? (
              '重新出題'
            ) : (
              '生成檢核題'
            )}
          </button>
          </div>
        </div>
        <p className="text-xs leading-5 text-slate-600">本地題庫不呼叫外部 AI。雲端出題逾時或無法取得有效題目時，會自動改用題庫。</p>

        {(ac.isPending) && (
          <div className="space-y-1.5" aria-live="polite">
            <p className="flex items-center gap-1.5 text-xs text-amber-700">
              <Spinner className="h-3 w-3" />
              {ac.variables === 'local' ? '正在讀取本地題庫…' : 'AI 正在生成檢核題，請稍候…'}
            </p>
            <div className="h-1 w-full overflow-hidden rounded-full bg-amber-100">
              <div className="q-progress-bar h-full w-1/3 rounded-full bg-amber-600" />
            </div>
          </div>
        )}

        {remaining === 0 ? (
          <p role="status" className="text-xs text-amber-800">已達 {MAX_SURVEY_QUESTIONS} 題上限，請先刪減題目並儲存。</p>
        ) : ac.data && ac.data.checks.length > remaining ? (
          <p role="status" className="text-xs text-amber-800">還能加入 {remaining} 題，請調整勾選數量。</p>
        ) : ac.isIdle && (
          <p className="text-xs text-slate-600">
            AI 會依主題建議情境和插入位置。檢核題計入 {MAX_SURVEY_QUESTIONS} 題上限，目前還能加入 {remaining} 題。
          </p>
        )}

        {(ac.isPending) && (
          <div className="space-y-1.5">
            {[1, 2].map((i) => (
              <div key={i} className="h-12 animate-pulse rounded bg-slate-200/60" />
            ))}
          </div>
        )}

        {ac.error && <p className="text-xs text-red-600">檢核題暫時無法取得，請確認已儲存並稍後重試。</p>}

        {ac.data?.note && (
          <p className="rounded bg-slate-100/80 px-3 py-2 text-xs text-slate-600">
            <InlineIcon icon={Info} /> {ac.data.note}
          </p>
        )}

        {ac.data && ac.data.checks.length > 0 && (
          <div className="space-y-2">
            {(ac.data.requestedModel || ac.data.model === 'local-checks') && <p role="status" className="text-xs leading-5 text-teal-800">{modelSwitchNote(ac.data)}</p>}
            {ac.data.model && ac.data.model !== 'local-checks' && <p className="text-xs text-slate-500">檢核題由 {MODEL_NAMES[ac.data.model]} 生成</p>}
            {ac.data.checks.map((c, i) => (
              <label
                key={i}
                className={`flex cursor-pointer items-start gap-3 rounded-lg border p-3 transition-colors has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-60 ${
                  selected.has(i)
                    ? 'border-amber-500 bg-amber-100/40'
                    : 'border-slate-200 bg-white hover:border-amber-300'
                }`}
              >
                <input
                  type="checkbox"
                  aria-label={`插入 Q${c.insertAfterIndex} 之後：${c.question.title}`}
                  checked={selected.has(i)}
                  disabled={!selected.has(i) && selected.size >= remaining}
                  onChange={() => toggleSelect(i)}
                  className="mt-1 size-5 shrink-0 accent-amber-600 disabled:cursor-not-allowed"
                />
                <div className="flex-1 text-xs">
                  <div className="flex items-center gap-2 mb-1">
                    <span className="rounded bg-amber-200 px-1.5 py-0.5 text-[10px] font-bold text-amber-900">
                      插入 Q{c.insertAfterIndex} 之後
                    </span>
                    <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] text-slate-600">
                      {labelForKind(c.question.kind)}
                    </span>
                  </div>
                  <p className="font-semibold text-slate-800">{c.question.title}</p>
                  {c.question.options && (
                    <ul className="mt-1 ml-3 text-slate-600 list-disc list-outside">
                      {c.question.options.map((o, j) => (
                        <li key={j}>{o.label}</li>
                      ))}
                    </ul>
                  )}
                  <p className="mt-1 text-[11px] text-slate-500">
                    正解：<span className="font-mono text-amber-700">{c.question.correctValue}</span>
                  </p>
                  <p className="mt-0.5 text-[10px] text-slate-400 italic">
                    {c.question.reasoning}
                  </p>
                </div>
              </label>
            ))}
            <div className="flex justify-end">
              <button
                type="button"
                disabled={!canApply}
                onClick={applySelected}
                className="min-h-10 shrink-0 rounded-md bg-[#126b8a] px-4 py-1.5 text-xs font-bold text-white shadow-sm hover:bg-[#0f5d78] disabled:opacity-50"
              >
                套用選中的 {selected.size} 題 →
              </button>
            </div>
          </div>
        )}
      </div>

      <div className="my-3 h-px bg-slate-200" />

      {/* ─── B：上架前 AI 預審 ─── */}
      <div className="relative space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm font-semibold text-slate-700"><Search aria-hidden="true" size={16} strokeWidth={1.8} className="inline-block shrink-0 align-text-bottom" /> 上架前 AI 預審</p>
          <button
            type="button"
            onClick={() => pr.mutate(model)}
            disabled={busy}
            className="min-h-10 shrink-0 rounded-md bg-[#126b8a] px-3 py-1.5 text-xs font-bold text-white shadow-sm transition-all hover:-translate-y-0.5 hover:bg-[#0f5d78] disabled:opacity-60 disabled:hover:translate-y-0"
          >
            {pr.isPending ? '審核中…' : pr.isSuccess ? '重新預審' : '取得預審'}
          </button>
        </div>

        {pr.isIdle && (
          <p className="text-xs text-slate-600">
            送審前先讓 AI 把關紅線（個資、誘導性、敏感字），把退件風險降到最低。
          </p>
        )}

        {pr.error && <p className="text-xs text-red-600">{SURVEY_MODELS[model]} 暫時無法預審，請稍後重試或切換模型</p>}

        {pr.isPending && (
          <div className="space-y-1.5" role="status">
            <p className="text-xs text-slate-600">AI 正在預審，請稍候…</p>
            {[1, 2, 3].map((i) => (
              <div key={i} className="h-3 animate-pulse rounded bg-slate-200/60" style={{ width: `${100 - i * 10}%` }} />
            ))}
          </div>
        )}

        {pr.data && (
          <>
            {pr.data.requestedModel && <p role="status" className="text-xs leading-5 text-teal-800">{modelSwitchNote(pr.data)}</p>}
            <p className="text-xs text-slate-500">預審由 {MODEL_NAMES[pr.data.model]} 完成</p>
            <PreReviewBlock result={pr.data} />
          </>
        )}
      </div>
    </section>
  );
}

function PreReviewBlock({ result }: { result: ReturnType<typeof usePreReview>['data'] }) {
  if (!result) return null;
  const decisionColor =
    result.decision === 'approve'
      ? 'bg-green-100 text-green-700'
      : result.decision === 'approve_with_changes'
        ? 'bg-amber-100 text-amber-800'
        : 'bg-red-100 text-red-700';
  const decisionLabel =
    result.decision === 'approve'
      ? '可上架'
      : result.decision === 'approve_with_changes'
        ? '建議修改後上架'
        : '建議勿送審';

  return (
    <div className="space-y-3 rounded-lg bg-white p-3 border border-slate-200">
      <div className="flex items-center gap-3">
        <div className="text-center">
          <div className={`text-3xl font-extrabold ${
            result.score >= 80 ? 'text-green-600' :
            result.score >= 60 ? 'text-amber-600' :
            'text-red-600'
          }`}>{result.score}</div>
          <div className="text-[9px] uppercase tracking-wide text-slate-400">/ 100</div>
        </div>
        <div className="flex-1">
          <span className={`inline-block rounded-full px-2 py-0.5 text-[10px] font-bold ${decisionColor}`}>
            {decisionLabel}
          </span>
          <p className="mt-1 text-xs text-slate-600 leading-relaxed">{result.summaryForSurveyor}</p>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-2 text-center text-xs">
        <div className="rounded bg-slate-50 p-1.5">
          <p className="font-bold text-slate-700">{result.estimatedCompletionRate}%</p>
          <p className="text-[10px] text-slate-500">預估完成率</p>
        </div>
        <div className="rounded bg-slate-50 p-1.5">
          <p className={`font-bold ${result.hasAntiCheatMechanism ? 'text-green-600' : 'text-amber-600'}`}>
            {result.hasAntiCheatMechanism ? <><InlineIcon icon={CircleCheck} size={14} /> 已有</> : <><InlineIcon icon={TriangleAlert} size={14} /> 缺少</>}
          </p>
          <p className="text-[10px] text-slate-500">反作弊機制</p>
        </div>
      </div>

      {result.redFlags.length > 0 && (
        <div>
          <p className="text-[10px] font-semibold uppercase tracking-wide text-red-600 mb-1.5">
            <Flag aria-hidden="true" size={16} strokeWidth={1.8} className="inline-block shrink-0 align-text-bottom" /> 紅線提醒（{result.redFlags.length}）
          </p>
          <ul className="space-y-1">
            {result.redFlags.map((f, i) => (
              <li key={i} className={`rounded p-2 text-xs ${
                f.severity === 'high' ? 'border border-red-300 bg-red-50/60' :
                f.severity === 'medium' ? 'border border-amber-300 bg-amber-50/60' :
                'border border-slate-200 bg-slate-50/60'
              }`}>
                <div className="flex items-center gap-2 mb-0.5">
                  <span className={`rounded-full px-1.5 py-0.5 text-[9px] font-bold ${
                    f.severity === 'high' ? 'bg-red-200 text-red-800' :
                    f.severity === 'medium' ? 'bg-amber-200 text-amber-800' :
                    'bg-slate-200 text-slate-700'
                  }`}>
                    {SEVERITY_LABELS[f.severity] ?? f.severity.toUpperCase()}
                  </span>
                  {f.questionIndex != null && (
                    <span className="text-[10px] text-slate-500">Q{f.questionIndex}</span>
                  )}
                  <span className="font-semibold text-slate-800">{f.issue}</span>
                </div>
                <p className="text-[11px] text-slate-600">→ {f.suggestedFix}</p>
              </li>
            ))}
          </ul>
        </div>
      )}

      {result.warnings.length > 0 && (
        <div>
          <p className="text-[10px] font-semibold uppercase tracking-wide text-amber-600 mb-1"><InlineIcon icon={TriangleAlert} size={15} /> 警告</p>
          <ul className="space-y-0.5">
            {result.warnings.map((w, i) => (
              <li key={i} className="text-xs text-slate-600 pl-3">· {w}</li>
            ))}
          </ul>
        </div>
      )}

      {result.compliments.length > 0 && (
        <div>
          <p className="text-[10px] font-semibold uppercase tracking-wide text-green-600 mb-1"><InlineIcon icon={CircleCheck} /> 加分項</p>
          <ul className="space-y-0.5">
            {result.compliments.map((c, i) => (
              <li key={i} className="text-xs text-slate-600 pl-3">· {c}</li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

function labelForKind(kind: AttentionCheckSuggestion['question']['kind']): string {
  return { instruction: '指令型', common_sense: '常識型', arithmetic: '計算型', situational: '情境型' }[kind];
}

function checkToSurveyQuestion(c: AttentionCheckSuggestion): SurveyQuestion {
  if (c.question.type === 'single_choice') {
    return {
      type: 'single_choice',
      title: c.question.title,
      sortOrder: -1,
      isRequired: true,
      config: { isAttentionCheck: true, correctValue: c.question.correctValue, kind: c.question.kind },
      options: (c.question.options ?? []).map((o, i) => ({ label: o.label, sortOrder: i })),
    };
  }
  return {
    type: 'text',
    title: c.question.title,
    sortOrder: -1,
    isRequired: true,
    config: { isAttentionCheck: true, correctValue: c.question.correctValue, kind: c.question.kind },
  };
}

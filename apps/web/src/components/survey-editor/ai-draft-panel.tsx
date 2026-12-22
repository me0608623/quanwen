'use client';

import { Check, FilePenLine, Minus, Plus, RefreshCw } from 'lucide-react';
import { InlineIcon } from '@/components/icons/inline-icon';
import { useTaskModel } from '@/hooks/use-task-model';
import { SurveyModelSelect } from '@/components/survey-editor/survey-model-select';
import { FREE_MODEL_HINT, modelSwitchNote, MODEL_NAMES, type ResultModel, SURVEY_MODELS, type SurveyModel } from '@/lib/survey-models';
import { useState } from 'react';
import {
  useAiDraft,
  useAiUsage,
  useRegenerateQuestion,
  AiDraftResult,
} from '@/hooks/use-surveys';
import { Spinner } from '@/components/ui/spinner';

interface AiDraftPanelProps {
  onApply: (draft: AiDraftResult) => boolean | void;
  preset?: {topic: string; purpose: string; targetAudience: string; questionCount: number};
  onClose?: () => void;
}

// 顯示於預覽的 DB 題型標籤
const TYPE_LABEL: Record<string, string> = {
  single_choice: '單選',
  multiple_choice: '多選',
  text: '開放問答',
  rating: '評分',
  matrix: '矩陣',
};

// 生成可指定的題型(含學術量表變體)。scale_* 最終會變成帶錨點的 rating。
type GenType =
  | 'single_choice'
  | 'multiple_choice'
  | 'text'
  | 'rating'
  | 'scale_agreement'
  | 'scale_frequency';

const TYPE_OPTIONS: { value: GenType; label: string; hint?: string }[] = [
  { value: 'single_choice', label: '單選' },
  { value: 'multiple_choice', label: '多選' },
  { value: 'rating', label: '評分' },
  { value: 'scale_agreement', label: '同意度量表', hint: '非常不同意 → 非常同意（0~5）' },
  { value: 'scale_frequency', label: '頻率量表', hint: '從來沒有 → 總是如此（0~5）' },
  { value: 'text', label: '開放問答' },
];
const DEFAULT_TYPE_COUNT = 3;

export function AiDraftPanel({ onApply, preset, onClose }: AiDraftPanelProps) {
  const [model, setModel] = useTaskModel('draft');
  const [questionModels, setQuestionModels] = useState<Record<number, { model: ResultModel; requestedModel?: SurveyModel }>>({});
  const [topic, setTopic] = useState(preset?.topic ?? '');
  const [purpose, setPurpose] = useState(preset?.purpose ?? '');
  const [questionCount, setQuestionCount] = useState(preset?.questionCount ?? 8);
  const [targetAudience, setTargetAudience] = useState(preset?.targetAudience ?? '');
  // Phase II.15: 逐題型題數。key 存在 = 該型被勾選;value = 題數。
  const [typeCounts, setTypeCounts] = useState<Partial<Record<GenType, number>>>({});
  const [open, setOpen] = useState(!!preset);
  // Phase II.14: 生成後先進 preview，使用者可逐題重生 / 換角度，再套用
  const [draft, setDraft] = useState<AiDraftResult | null>(null);
  const [regenIdx, setRegenIdx] = useState<number | null>(null);

  const aiDraft = useAiDraft();
  const regenQ = useRegenerateQuestion();
  const busy = aiDraft.isPending || regenQ.isPending;
  const { data: usage } = useAiUsage();

  const toggleType = (t: GenType) =>
    setTypeCounts((prev) => {
      if (t in prev) {
        const next = { ...prev };
        delete next[t];
        return next;
      }
      return { ...prev, [t]: DEFAULT_TYPE_COUNT };
    });

  const setTypeCount = (t: GenType, n: number) =>
    setTypeCounts((prev) => ({ ...prev, [t]: Math.max(1, Math.min(20, n || 1)) }));

  // 已勾選的題型規格(供送出 + 計算總題數)
  const typeSpecs = (Object.entries(typeCounts) as [GenType, number][])
    .filter(([, c]) => c > 0)
    .map(([type, count]) => ({ type, count }));
  const specsTotal = typeSpecs.reduce((sum, s) => sum + s.count, 0);
  const hasSpecs = typeSpecs.length > 0;

  const handleGenerate = async (avoidTitles?: string[]) => {
    if (busy || topic.trim().length < 2) return;
    regenQ.reset();
    try {
      const result = await aiDraft.mutateAsync({
        model,
        topic,
        purpose: purpose.trim() || undefined,
        questionCount: hasSpecs ? undefined : questionCount,
        targetAudience: targetAudience.trim() || undefined,
        typeSpecs: hasSpecs ? typeSpecs : undefined,
        avoidTitles,
      });
      setQuestionModels({});
      setDraft(result);
    } catch (err) {
      console.warn('AI draft generation failed', err);
    }
  };

  const handleRegenOne = async (idx: number) => {
    if (!draft || busy) return;
    aiDraft.reset();
    setRegenIdx(idx);
    try {
      const current = draft.questions[idx];
      const result = await regenQ.mutateAsync({
        model,
        topic,
        purpose: purpose.trim() || undefined,
        currentTitle: current?.title ?? '',
        otherTitles: draft.questions.filter((_, i) => i !== idx).map((q) => q.title),
        preferredType: current?.type === 'single_choice' || current?.type === 'multiple_choice'
          || current?.type === 'text' || current?.type === 'rating' ? current.type : undefined,
      });
      setQuestionModels(prev => ({ ...prev, [idx]: { model: result.model, requestedModel: result.requestedModel } }));
      setDraft({
        ...draft,
        questions: draft.questions.map((q, i) => (i === idx ? result.question : q)),
      });
    } catch (err) {
      console.warn('regen question failed', err);
    } finally {
      setRegenIdx(null);
    }
  };

  const handleApply = () => {
    if (!draft) return;
    if (onApply(draft) === false) return;
    reset();
  };

  const reset = () => {
    aiDraft.reset();
    regenQ.reset();
    setDraft(null);
    setOpen(false);
    onClose?.();
  };

  return (
    <div>
      <button
        type="button"
        disabled={!!preset && busy}
        onClick={() => preset ? reset() : setOpen((v) => !v)}
        className="flex items-center gap-1.5 rounded-md border border-primary/50 bg-primary/10 px-3 py-1.5 text-sm font-medium text-blue-700 hover:bg-primary/20"
      >
        <FilePenLine aria-hidden="true" size={16} strokeWidth={1.8} className="inline-block shrink-0 align-text-bottom" /> {preset ? '關閉 AI 客製化' : 'AI 草稿生成'}
      </button>

      {open && (
        <div className="mt-3 rounded-lg border border-border bg-muted/30 p-4 space-y-3">
          <SurveyModelSelect
            label="草稿模型"
            value={model}
            disabled={busy}
            onChange={next => { setModel(next); aiDraft.reset(); regenQ.reset(); }}
          />
          <p className="text-xs text-slate-600">{FREE_MODEL_HINT}</p>
          {(aiDraft.error || regenQ.error) && (
            <p role="alert" className="text-xs text-destructive">
              {SURVEY_MODELS[model]} 未能生成題目，請確認額度，稍後重試或切換模型。{draft && '原草稿已保留。'}
            </p>
          )}
          {usage && (
            <p className="text-xs text-muted-foreground">
              {usage.tier.toUpperCase()} 方案 · 今日 AI 出題剩餘{' '}
              {Number.isFinite(usage.remaining.generateQuestions) ? usage.remaining.generateQuestions : '∞'}/
              {Number.isFinite(usage.limits.generateQuestions) ? usage.limits.generateQuestions : '∞'} 次
            </p>
          )}
          {/* 輸入區 — draft 出來後收合，避免畫面太長 */}
          {!draft && (
            <>
              <p className="text-sm font-medium">AI 自動產生問卷題目</p>

              <div>
                <label className="mb-1 block text-xs text-muted-foreground">研究主題 *</label>
                <input
                  type="text"
                  aria-label="研究主題"
                  value={topic}
                  onChange={(e) => setTopic(e.target.value)}
                  placeholder="例：大學生對 AI 工具的使用習慣"
                  maxLength={200}
                  className="w-full rounded border border-input bg-background px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs text-muted-foreground">
                  研究目的（選填，描述越清楚 AI 生得越貼題）
                </label>
                <textarea
                  aria-label="研究目的"
                  value={purpose}
                  onChange={(e) => setPurpose(e.target.value)}
                  placeholder="例：了解使用頻率、品牌偏好與付費意願，作為新產品定位依據"
                  maxLength={500}
                  rows={2}
                  className="w-full resize-none rounded border border-input bg-background px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary"
                />
              </div>

              <div className="flex flex-wrap gap-4">
                {!hasSpecs && (
                  <div className="min-w-0 flex-1">
                    <label className="mb-1 block text-xs text-muted-foreground">題目數量</label>
                    <input
                      type="number"
                      min={3}
                      max={20}
                      aria-label="題目數量"
                      value={questionCount}
                      onChange={(e) => setQuestionCount(Number(e.target.value))}
                      className="w-full rounded border border-input bg-background px-3 py-2 text-sm"
                    />
                  </div>
                )}
                <div className="min-w-0 flex-1">
                  <label className="mb-1 block text-xs text-muted-foreground">目標受眾（選填）</label>
                  <input
                    type="text"
                    aria-label="目標受眾"
                    value={targetAudience}
                    onChange={(e) => setTargetAudience(e.target.value)}
                    placeholder="例：18-35 歲學生"
                    className="w-full rounded border border-input bg-background px-3 py-2 text-sm"
                  />
                </div>
              </div>

              <div>
                <label className="mb-1 block text-xs text-muted-foreground">
                  題型與題數（選填，可複選；勾選後設定各題型題數，不選則由 AI 自由混搭）
                </label>
                <div className="space-y-1.5">
                  {TYPE_OPTIONS.map((opt) => {
                    const active = opt.value in typeCounts;
                    const count = typeCounts[opt.value] ?? DEFAULT_TYPE_COUNT;
                    return (
                      <div
                        key={opt.value}
                        className={
                          'flex items-center gap-2 rounded-md border px-2.5 py-1.5 transition-colors ' +
                          (active ? 'border-primary bg-primary/5' : 'border-border')
                        }
                      >
                        <button
                          type="button"
                          onClick={() => toggleType(opt.value)}
                          className={
                            'flex items-center gap-1.5 text-xs font-medium ' +
                            (active ? 'text-primary' : 'text-muted-foreground')
                          }
                        >
                          <span
                            className={
                              'inline-flex h-4 w-4 items-center justify-center rounded border text-[10px] leading-none ' +
                              (active
                                ? 'border-primary bg-primary text-primary-foreground'
                                : 'border-border')
                            }
                          >
                            {active && <InlineIcon icon={Check} size={12} />}
                          </span>
                          {opt.label}
                        </button>
                        {opt.hint && (
                          <span className="text-[10px] text-muted-foreground">{opt.hint}</span>
                        )}
                        {active && (
                          <div className="ml-auto flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => setTypeCount(opt.value, count - 1)}
                              className="flex h-6 w-6 items-center justify-center rounded border border-border text-sm text-muted-foreground hover:bg-muted"
                              aria-label="減少題數"
                            >
                              <InlineIcon icon={Minus} size={14} />
                            </button>
                            <input
                              type="number"
                              min={1}
                              max={20}
                              aria-label={opt.label + '題數'}
                              value={count}
                              onChange={(e) => setTypeCount(opt.value, Number(e.target.value))}
                              className="w-12 rounded border border-input bg-background px-1.5 py-1 text-center text-sm"
                            />
                            <button
                              type="button"
                              onClick={() => setTypeCount(opt.value, count + 1)}
                              className="flex h-6 w-6 items-center justify-center rounded border border-border text-sm text-muted-foreground hover:bg-muted"
                              aria-label="增加題數"
                            >
                              <InlineIcon icon={Plus} size={14} />
                            </button>
                            <span className="text-[11px] text-muted-foreground">題</span>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
                {hasSpecs && (
                  <p className="mt-1.5 text-[11px] font-medium text-primary">
                    共 {specsTotal} 題
                    {specsTotal > 30 ? '（超過上限 30，將自動截斷）' : ''}
                  </p>
                )}
              </div>

              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => handleGenerate()}
                  disabled={busy || topic.trim().length < 2}
                  className="inline-flex items-center justify-center gap-2 rounded-md bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground hover:bg-primary/90 disabled:opacity-60"
                >
                  {aiDraft.isPending ? (
                    <>
                      <Spinner />
                      生成中…
                    </>
                  ) : (
                    '產生草稿'
                  )}
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={reset}
                  className="rounded-md border px-4 py-2 text-sm text-muted-foreground hover:bg-muted"
                >
                  取消
                </button>
              </div>

              {aiDraft.isPending && (
                <div className="space-y-1.5" aria-live="polite">
                  <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
                    <Spinner className="h-3 w-3 text-primary" />
                    AI 正在生成草稿，請稍候…
                  </p>
                  <div className="h-1 w-full overflow-hidden rounded-full bg-muted">
                    <div className="q-progress-bar h-full w-1/3 rounded-full bg-primary" />
                  </div>
                </div>
              )}
            </>
          )}

          {/* Phase II.14: 預覽 + 逐題重生 + 換角度 */}
          {draft && (
            <div className="space-y-3">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <p className="text-sm font-semibold text-slate-900">{draft.title}</p>
                  {draft.requestedModel && <p role="status" className="text-xs leading-5 text-teal-800">{modelSwitchNote(draft)}</p>}
                  <p className="text-xs text-slate-500">草稿由 {MODEL_NAMES[draft.model]} 生成</p>
                  {draft.description && (
                    <p className="text-xs text-slate-500">{draft.description}</p>
                  )}
                </div>
                <span className="shrink-0 rounded-full bg-primary/10 px-2 py-0.5 text-[11px] font-medium text-primary">
                  {draft.questions.length} 題
                </span>
              </div>

              {draft.notes && draft.notes.length > 0 && (
                <div className="rounded border border-amber-300 bg-amber-50/60 p-2 text-[11px] text-amber-800">
                  AI 自動調整：{draft.notes.join('；')}
                </div>
              )}

              <ul className="space-y-1.5 max-h-72 overflow-y-auto pr-1">
                {draft.questions.map((q, i) => {
                  const cfg = q.config as
                    | { minLabel?: string; maxLabel?: string; maxRating?: number; scaleStart?: number }
                    | undefined;
                  const isScale = q.type === 'rating' && !!(cfg?.minLabel || cfg?.maxLabel);
                  const start = cfg?.scaleStart === 0 ? 0 : 1;
                  const max = cfg?.maxRating ?? 5;
                  return (
                    <li
                      key={i}
                      className="flex items-start gap-2 rounded border border-border bg-background px-2.5 py-2"
                    >
                      <span className="mt-0.5 shrink-0 rounded bg-muted px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
                        {isScale ? '量表' : TYPE_LABEL[q.type] ?? q.type}
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="text-xs text-slate-800">
                          {i + 1}. {q.title}
                        </p>
                        {questionModels[i] && (
                          <p className="text-[11px] text-slate-500">{modelSwitchNote(questionModels[i])}已用 {MODEL_NAMES[questionModels[i].model]} 換題</p>
                        )}
                        {q.options && q.options.length > 0 && (
                          <p className="mt-0.5 truncate text-[10px] text-slate-400">
                            {q.options.map((o) => o.label).join(' / ')}
                          </p>
                        )}
                        {isScale && (
                          <p className="mt-0.5 truncate text-[10px] text-slate-400">
                            {cfg?.minLabel} … {cfg?.maxLabel}（{start}–{max} 分）
                          </p>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() => handleRegenOne(i)}
                        disabled={busy}
                        aria-label="換一題"
                        title="換一題"
                        className="shrink-0 rounded border border-border px-1.5 py-0.5 text-[11px] text-muted-foreground hover:bg-muted disabled:opacity-50"
                      >
                        {regenIdx === i ? '…' : <RefreshCw aria-hidden="true" size={14} strokeWidth={1.8} className="inline-block shrink-0 align-text-bottom" />}
                      </button>
                    </li>
                  );
                })}
              </ul>

              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={busy}
                  onClick={handleApply}
                  className="rounded-md bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground hover:bg-primary/90"
                >
                  <InlineIcon icon={Check} size={14} /> 套用到編輯器
                </button>
                <button
                  type="button"
                  onClick={() => handleGenerate(draft.questions.map((q) => q.title))}
                  disabled={busy}
                  className="rounded-md border border-primary/50 px-4 py-2 text-sm font-medium text-primary hover:bg-primary/10 disabled:opacity-60"
                >
                  {aiDraft.isPending ? '重新生成中…' : '換個角度重新生成整份'}
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={reset}
                  className="rounded-md border px-4 py-2 text-sm text-muted-foreground hover:bg-muted"
                >
                  取消
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

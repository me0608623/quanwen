'use client';

import { useMemo, useState } from 'react';
import { SurveyQuestion } from '@/hooks/use-surveys';
import { ImageUploader } from './image-uploader';

type DisplayQuestionType =
  | 'single_choice'
  | 'multiple_choice'
  | 'text'
  | 'rating'
  | 'numeric'
  | 'yes_no'
  | 'dropdown'
  | 'matrix'
  | 'encrypted';

const TYPE_LABELS: Record<DisplayQuestionType, string> = {
  single_choice: '單選',
  multiple_choice: '多選',
  text: '問答',
  rating: '評分',
  numeric: '數字',
  yes_no: '是/否',
  dropdown: '下拉選單',
  matrix: '矩陣量表',
  encrypted: '個資加密題',
};

const DEFAULT_MATRIX_COLUMNS = ['非常不同意', '不同意', '普通', '同意', '非常同意'];

interface SkipLogicRule {
  selectedOptionId?: string;
  selectedRating?: number;
  skipToQuestionIndex?: number;
  skipToEnd?: boolean;
}

interface QuestionEditorProps {
  question: SurveyQuestion;
  index: number;
  onChange: (q: SurveyQuestion) => void;
  onRemove: () => void;
  /** 複製此題（插入到本題下方，標題加「（複本）」供微調） */
  onDuplicate?: () => void;
  ratingSiblings?: Array<{ index: number; title: string }>;
  jumpTargets?: Array<{ index: number; title: string }>;
}

type ActiveTab = 'content' | 'logic';

export function QuestionEditor({
  question,
  index,
  onChange,
  onRemove,
  onDuplicate,
  ratingSiblings = [],
  jumpTargets = [],
}: QuestionEditorProps) {
  const [activeTab, setActiveTab] = useState<ActiveTab>('content');
  const displayType = useMemo<DisplayQuestionType>(() => {
    if (question.type === 'text' && question.config?.encrypted === true) return 'encrypted';
    if (question.type === 'text' && question.config?.inputType === 'numeric') return 'numeric';
    if (question.type === 'single_choice' && question.config?.variant === 'yes_no') return 'yes_no';
    if (question.type === 'single_choice' && question.config?.renderAs === 'dropdown') return 'dropdown';
    return question.type as DisplayQuestionType;
  }, [question.type, question.config]);

  const rules = useMemo(() => {
    const raw = question.config?.skipLogic as SkipLogicRule[] | undefined;
    return Array.isArray(raw) ? raw : [];
  }, [question.config]);

  const updateField = <K extends keyof SurveyQuestion>(key: K, value: SurveyQuestion[K]) =>
    onChange({ ...question, [key]: value });

  const patchConfig = (nextConfig: Record<string, unknown>) => {
    onChange({ ...question, config: nextConfig });
  };

  const updateSkipLogic = (nextRules: SkipLogicRule[]) => {
    const nextConfig = { ...(question.config ?? {}) } as Record<string, unknown>;
    if (nextRules.length === 0) {
      delete nextConfig.skipLogic;
    } else {
      nextConfig.skipLogic = nextRules;
    }
    patchConfig(nextConfig);
  };

  const updateOption = (i: number, label: string) => {
    const options = (question.options ?? []).map((o, idx) => (idx === i ? { ...o, label } : o));
    onChange({ ...question, options });
  };

  const addOption = () => {
    const options = [...(question.options ?? []), { id: crypto.randomUUID(), label: '', sortOrder: question.options?.length ?? 0 }];
    onChange({ ...question, options });
  };

  const removeOption = (i: number) => {
    const options = (question.options ?? []).filter((_, idx) => idx !== i).map((o, idx) => ({ ...o, sortOrder: idx }));
    const config = { ...question.config };
    for (const key of ['minSelectedChoices', 'maxSelectedChoices']) {
      const limit = config[key];
      if (typeof limit === 'number' && limit > options.length) delete config[key];
    }
    onChange({ ...question, options, config });
  };
  const isChoiceType = displayType === 'single_choice' || displayType === 'multiple_choice' || displayType === 'yes_no' || displayType === 'dropdown';
  const isRatingLike = displayType === 'rating';
  const isNumeric = displayType === 'numeric';
  const isMatrix = displayType === 'matrix';

  const matrixConfig = (question.config?.matrix ?? {}) as { rows?: string[]; columns?: string[]; multiple?: boolean };
  const matrixRows = matrixConfig.rows ?? [];
  const matrixColumns = matrixConfig.columns ?? [];
  const matrixMultiple = matrixConfig.multiple === true;
  const writeMatrix = (rows: string[], columns: string[], multiple: boolean = matrixMultiple) =>
    patchConfig({ ...(question.config ?? {}), matrix: { rows, columns, ...(multiple ? { multiple: true } : {}) } });
  const updateMatrixRow = (i: number, v: string) => writeMatrix(matrixRows.map((r, idx) => (idx === i ? v : r)), matrixColumns);
  const addMatrixRow = () => writeMatrix([...matrixRows, ''], matrixColumns);
  const removeMatrixRow = (i: number) => writeMatrix(matrixRows.filter((_, idx) => idx !== i), matrixColumns);
  const updateMatrixColumn = (i: number, v: string) => writeMatrix(matrixRows, matrixColumns.map((c, idx) => (idx === i ? v : c)));
  const addMatrixColumn = () => writeMatrix(matrixRows, [...matrixColumns, '']);
  const removeMatrixColumn = (i: number) => writeMatrix(matrixRows, matrixColumns.filter((_, idx) => idx !== i));

  const addRule = () => {
    const next: SkipLogicRule = {};
    if (isChoiceType) {
      const firstOption = question.options?.[0];
      next.selectedOptionId = firstOption?.id ?? `option-${0}`;
    } else if (isRatingLike) {
      next.selectedRating = 3;
    } else {
      return;
    }
    updateSkipLogic([...rules, next]);
  };

  const updateRule = (ruleIndex: number, patch: Partial<SkipLogicRule>) => {
    const next = rules.map((rule, idx) => (idx === ruleIndex ? { ...rule, ...patch } : rule));
    updateSkipLogic(next);
  };

  const removeRule = (ruleIndex: number) => {
    updateSkipLogic(rules.filter((_, idx) => idx !== ruleIndex));
  };

  const optionItems = (question.options ?? []).map((option, optionIndex) => ({
    value: option.id ?? `option-${optionIndex}`,
    label: option.label || `選項 ${optionIndex + 1}`,
  }));

  const applyDisplayType = (nextType: DisplayQuestionType) => {
    const baseConfig = { ...(question.config ?? {}) } as Record<string, unknown>;
    delete baseConfig.variant;
    delete baseConfig.renderAs;
    delete baseConfig.inputType;
    delete baseConfig.encrypted;
    delete baseConfig.minSelectedChoices;
    delete baseConfig.maxSelectedChoices;

    if (nextType === 'encrypted') {
      onChange({ ...question, type: 'text', options: undefined, config: { ...baseConfig, encrypted: true } });
      return;
    }

    if (nextType === 'matrix') {
      const existing = question.config?.matrix as { rows?: string[]; columns?: string[] } | undefined;
      onChange({
        ...question,
        type: 'matrix',
        options: undefined,
        config: {
          ...baseConfig,
          matrix: {
            rows: existing?.rows?.length ? existing.rows : [''],
            columns: existing?.columns?.length ? existing.columns : [...DEFAULT_MATRIX_COLUMNS],
          },
        },
      });
      return;
    }
    // 切換到非矩陣題型時，移除矩陣設定避免殘留
    delete baseConfig.matrix;

    if (nextType === 'numeric') {
      onChange({
        ...question,
        type: 'text',
        options: undefined,
        config: { ...baseConfig, inputType: 'numeric' },
      });
      return;
    }
    if (nextType === 'yes_no') {
      onChange({
        ...question,
        type: 'single_choice',
        options: [
          { id: 'yes', label: '是', sortOrder: 0 },
          { id: 'no', label: '否', sortOrder: 1 },
        ],
        config: { ...baseConfig, variant: 'yes_no' },
      });
      return;
    }
    if (nextType === 'dropdown') {
      onChange({
        ...question,
        type: 'single_choice',
        options: question.options?.length ? question.options : [{ id: crypto.randomUUID(), label: '', sortOrder: 0 }, { id: crypto.randomUUID(), label: '', sortOrder: 1 }],
        config: { ...baseConfig, renderAs: 'dropdown' },
      });
      return;
    }
    if (nextType === 'single_choice' || nextType === 'multiple_choice') {
      onChange({
        ...question,
        type: nextType,
        options: question.options?.length ? question.options : [{ id: crypto.randomUUID(), label: '', sortOrder: 0 }, { id: crypto.randomUUID(), label: '', sortOrder: 1 }],
        config: baseConfig,
      });
      return;
    }
    onChange({
      ...question,
      type: nextType,
      options: nextType === 'text' || nextType === 'rating' ? undefined : question.options,
      config: baseConfig,
    });
  };

  return (
    <div className="rounded-lg border border-border bg-card p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs font-semibold text-muted-foreground">Q{index + 1}</span>
        <select
          aria-label={`第 ${index + 1} 題類型`}
          value={displayType}
          onChange={(e) => applyDisplayType(e.target.value as DisplayQuestionType)}
          className="rounded border border-input bg-background px-2 py-1 text-xs"
        >
          {(Object.keys(TYPE_LABELS) as DisplayQuestionType[]).map((t) => (
            <option key={t} value={t}>
              {TYPE_LABELS[t]}
            </option>
          ))}
        </select>
        <label className="flex items-center gap-1 text-xs text-muted-foreground ml-auto">
          <input
            type="checkbox"
            checked={question.isRequired}
            onChange={(e) => updateField('isRequired', e.target.checked)}
            className="h-3 w-3"
          />
          必填
        </label>
        {onDuplicate && (
          <button
            type="button"
            onClick={onDuplicate}
            className="text-xs text-[#126b8a] hover:underline"
            title="複製此題到下方，再微調文字與選項"
          >
            複製此題
          </button>
        )}
        <button type="button" onClick={onRemove} className="text-xs text-destructive hover:underline">
          刪除
        </button>
      </div>

      <div className="flex items-center gap-2 border-b border-border pb-2">
        <button
          type="button"
          onClick={() => setActiveTab('content')}
          className={`text-xs px-2 py-1 rounded ${activeTab === 'content' ? 'bg-primary text-primary-foreground' : 'text-muted-foreground'}`}
        >
          內容
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('logic')}
          className={`text-xs px-2 py-1 rounded ${activeTab === 'logic' ? 'bg-primary text-primary-foreground' : 'text-muted-foreground'}`}
        >
          邏輯
        </button>
      </div>

      {activeTab === 'content' && (
        <div className="space-y-3">
          <input
            type="text"
            value={question.title}
            onChange={(e) => updateField('title', e.target.value)}
            placeholder="題目文字"
            className="w-full rounded border border-input bg-background px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary"
          />
          <textarea
            value={question.description ?? ''}
            onChange={(e) => updateField('description', e.target.value || undefined)}
            placeholder="題目說明（選填）"
            rows={2}
            className="w-full rounded border border-input bg-background px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary"
          />

          {/* QUA-279: Question image */}
          <ImageUploader
            value={question.imageUrl}
            onChange={(url) => updateField('imageUrl', url)}
            compact
            label="題目圖片（選填）"
          />

          {/* 題目影片：填答時顯示在題目上方並自動播放（靜音起播） */}
          <div>
            <input
              type="url"
              value={(question.config?.videoUrl as string | undefined) ?? ''}
              onChange={(e) => {
                const v = e.target.value.trim();
                const nextConfig = { ...(question.config ?? {}) } as Record<string, unknown>;
                if (v) nextConfig.videoUrl = v;
                else delete nextConfig.videoUrl;
                updateField('config', nextConfig);
              }}
              placeholder="影片連結（選填）：貼上 YouTube 或 Vimeo 網址"
              className="w-full rounded border border-input bg-background px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary"
            />
            <p className="mt-1 text-[11px] text-muted-foreground">
              填答時影片會顯示在題目上方並自動播放（瀏覽器政策：自動播放為靜音起播）。僅支援 YouTube / Vimeo。
            </p>
          </div>

          {isChoiceType && (
            <div className="space-y-2 pl-2">
              {(question.options ?? []).map((opt, i) => (
                <div key={i} className="flex items-center gap-2">
                  <span className="text-xs text-muted-foreground w-5">{i + 1}.</span>
                  <input
                    type="text"
                    value={opt.label}
                    onChange={(e) => updateOption(i, e.target.value)}
                    placeholder={`選項 ${i + 1}`}
                    className="min-w-0 flex-1 rounded border border-input bg-background px-2 py-1 text-sm"
                  />
                  <button type="button" onClick={() => removeOption(i)} className="text-xs text-muted-foreground hover:text-destructive">
                    X
                  </button>
                </div>
              ))}
              <button type="button" onClick={addOption} disabled={(question.options?.length ?? 0) >= 50} className="text-xs text-primary hover:underline disabled:opacity-50">
                + 新增選項
              </button>

              {displayType === 'multiple_choice' && (
                <fieldset className="flex flex-wrap gap-3 rounded-md bg-muted/40 p-3">
                  <legend className="text-xs font-medium">選取數量（選填）</legend>
                  {(['minSelectedChoices', 'maxSelectedChoices'] as const).map(key => (
                    <label key={key} className="flex items-center gap-2 text-sm">
                      {key === 'minSelectedChoices' ? '至少選' : '最多選'}
                      <select className="rounded border border-input bg-background p-1.5"
                        value={String(question.config?.[key] ?? '')}
                        onChange={e => {
                          const config = { ...question.config };
                          if (e.target.value) config[key] = Number(e.target.value);
                          else delete config[key];
                          patchConfig(config);
                        }}>
                        <option value="">不限</option>
                        {(question.options ?? []).map((_, i) => <option key={i} value={i + 1}>{i + 1} 項</option>)}
                      </select>
                    </label>
                  ))}
                  {!question.isRequired && <p className="w-full text-xs text-muted-foreground">選填題可以略過，有作答時才套用限制。</p>}
                </fieldset>
              )}

              {/* QUA-204: Randomization / shuffle setting for answer options */}
              <div className="flex items-center gap-2 mt-2 pt-2 border-t border-border">
                <span className="text-xs text-muted-foreground whitespace-nowrap">選項排序</span>
                <select
                  value={(question.config?.shuffleOption as string) ?? 'none'}
                  onChange={(e) => patchConfig({ ...(question.config ?? {}), shuffleOption: e.target.value })}
                  aria-label="選項排序方式"
                  className="rounded border border-input bg-background px-2 py-1 text-xs"
                >
                  <option value="none">固定順序</option>
                  <option value="all">隨機排序（全部）</option>
                  <option value="exceptLast">隨機排序（保留最後一項）</option>
                </select>
              </div>
            </div>
          )}

          {isRatingLike && (
            <div className="space-y-2 pl-2">
              <div className="flex items-center gap-2">
                <span className="text-xs text-muted-foreground">最大評分</span>
                <input
                  type="number"
                  min={2}
                  max={10}
                  value={(question.config?.maxRating as number) ?? 5}
                  onChange={(e) => patchConfig({ ...(question.config ?? {}), maxRating: Number(e.target.value) })}
                  className="w-16 rounded border border-input bg-background px-2 py-1 text-sm"
                />
              </div>
              <div className="flex items-center gap-2">
                <span className="text-xs text-muted-foreground">最低分標籤</span>
                <input
                  type="text"
                  placeholder="非常不同意"
                  value={(question.config?.minLabel as string | undefined) ?? ''}
                  onChange={(e) => patchConfig({ ...(question.config ?? {}), minLabel: e.target.value })}
                  className="min-w-0 flex-1 rounded border border-input bg-background px-2 py-1 text-sm"
                />
              </div>
              <div className="flex items-center gap-2">
                <span className="text-xs text-muted-foreground">最高分標籤</span>
                <input
                  type="text"
                  placeholder="非常同意"
                  value={(question.config?.maxLabel as string | undefined) ?? ''}
                  onChange={(e) => patchConfig({ ...(question.config ?? {}), maxLabel: e.target.value })}
                  className="min-w-0 flex-1 rounded border border-input bg-background px-2 py-1 text-sm"
                />
              </div>
              {ratingSiblings.length > 0 && (
                <div className="flex items-center gap-2">
                  <span className="text-xs text-muted-foreground">反向題</span>
                  <select
                    value={(question.config?.reverseOfIndex as number | undefined) ?? ''}
                    onChange={(e) => {
                      const value = e.target.value;
                      const next = { ...(question.config ?? {}) } as Record<string, unknown>;
                      if (value === '') delete next.reverseOfIndex;
                      else next.reverseOfIndex = Number(value);
                      patchConfig(next);
                    }}
                    aria-label="反向計分對應題目"
                    className="rounded border border-input bg-background px-2 py-1 text-xs"
                  >
                    <option value="">無</option>
                    {ratingSiblings.map((s) => (
                      <option key={s.index} value={s.index}>
                        Q{s.index + 1} {s.title}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>
          )}

          {isNumeric && (
            <div className="space-y-2 pl-2">
              <div className="flex items-center gap-2">
                <span className="text-xs text-muted-foreground">最小值</span>
                <input
                  type="number"
                  value={(question.config?.minValue as number) ?? 0}
                  onChange={(e) => patchConfig({ ...(question.config ?? {}), minValue: Number(e.target.value) })}
                  className="w-20 rounded border border-input bg-background px-2 py-1 text-sm"
                />
                <span className="text-xs text-muted-foreground">最大值</span>
                <input
                  type="number"
                  value={(question.config?.maxValue as number) ?? 100}
                  onChange={(e) => patchConfig({ ...(question.config ?? {}), maxValue: Number(e.target.value) })}
                  className="w-20 rounded border border-input bg-background px-2 py-1 text-sm"
                />
              </div>
            </div>
          )}

          {isMatrix && (
            <div className="space-y-3 pl-2">
              <div>
                <p className="mb-1 text-xs font-medium text-foreground">量表選項（欄）</p>
                <div className="space-y-1.5">
                  {matrixColumns.map((col, i) => (
                    <div key={i} className="flex items-center gap-2">
                      <span className="w-5 text-xs text-muted-foreground">{i + 1}.</span>
                      <input
                        type="text"
                        value={col}
                        onChange={(e) => updateMatrixColumn(i, e.target.value)}
                        placeholder={`選項 ${i + 1}（如：非常不同意）`}
                        className="min-w-0 flex-1 rounded border border-input bg-background px-2 py-1 text-sm"
                      />
                      <button type="button" onClick={() => removeMatrixColumn(i)} className="text-xs text-muted-foreground hover:text-destructive">
                        X
                      </button>
                    </div>
                  ))}
                </div>
                <button type="button" onClick={addMatrixColumn} className="mt-1 text-xs text-primary hover:underline">
                  + 新增量表選項
                </button>
              </div>

              <div>
                <p className="mb-1 text-xs font-medium text-foreground">陳述／子題（列）</p>
                <div className="space-y-1.5">
                  {matrixRows.map((row, i) => (
                    <div key={i} className="flex items-center gap-2">
                      <span className="w-5 text-xs text-muted-foreground">{i + 1}.</span>
                      <input
                        type="text"
                        value={row}
                        onChange={(e) => updateMatrixRow(i, e.target.value)}
                        placeholder={`陳述 ${i + 1}`}
                        className="min-w-0 flex-1 rounded border border-input bg-background px-2 py-1 text-sm"
                      />
                      <button type="button" onClick={() => removeMatrixRow(i)} className="text-xs text-muted-foreground hover:text-destructive">
                        X
                      </button>
                    </div>
                  ))}
                </div>
                <button type="button" onClick={addMatrixRow} className="mt-1 text-xs text-primary hover:underline">
                  + 新增陳述
                </button>
              </div>
              <label className="flex items-center gap-2 text-xs text-muted-foreground">
                <input
                  type="checkbox"
                  checked={matrixMultiple}
                  onChange={(e) => writeMatrix(matrixRows, matrixColumns, e.target.checked)}
                  className="h-3.5 w-3.5"
                />
                每列可複選（核取多個量表選項）
              </label>
              <p className="text-[11px] text-muted-foreground">
                {matrixMultiple
                  ? '複選矩陣：填答者可在每一列「陳述」勾選多個「量表選項」。'
                  : '單選矩陣：填答者會對每一列「陳述」，從上方「量表選項」各選一個。'}
              </p>
            </div>
          )}

          {displayType === 'encrypted' && (
            <div className="rounded border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-800">
              🔒 個資加密題：填答者的文字回答會以 AES-256-GCM 加密後儲存。問卷方（你）在統計、匯出、AI 分析中都只會看到「已加密」佔位字串；僅平台超級管理員可解密查看。適用於姓名、電話、地址、身分證等敏感個資。
            </div>
          )}

          <div className="rounded border border-border bg-muted/20 px-3 py-2">
            <label className="flex items-start gap-2 text-xs text-muted-foreground">
              <input
                type="checkbox"
                checked={question.config?.aiQualityCheckEnabled !== false}
                onChange={(e) => patchConfig({ ...(question.config ?? {}), aiQualityCheckEnabled: e.target.checked })}
                className="mt-0.5 h-3.5 w-3.5"
              />
              <span>啟用 AI 品質審核（此題）</span>
            </label>
          </div>
        </div>
      )}

      {activeTab === 'logic' && (
        <div className="space-y-3">
          {(isChoiceType || isRatingLike) && (
            <button type="button" onClick={addRule} className="text-xs text-primary hover:underline">
              + 新增跳題規則
            </button>
          )}

          {rules.length === 0 && (
            <p className="text-xs text-muted-foreground">尚未設定跳題規則。</p>
          )}

          {rules.map((rule, ruleIndex) => (
            <div key={ruleIndex} className="rounded border border-border p-2 space-y-2">
              <div className="text-xs font-medium">規則 {ruleIndex + 1}</div>

              {isChoiceType && (
                <div className="flex items-center gap-2">
                  <span className="text-xs text-muted-foreground">若選項為</span>
                  <select
                    value={rule.selectedOptionId ?? ''}
                    onChange={(e) => updateRule(ruleIndex, { selectedOptionId: e.target.value, selectedRating: undefined })}
                    aria-label="跳題條件:選項"
                    className="rounded border border-input bg-background px-2 py-1 text-xs"
                  >
                    {optionItems.map((item) => (
                      <option key={item.value} value={item.value}>
                        {item.label}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {isRatingLike && (
                <div className="flex items-center gap-2">
                  <span className="text-xs text-muted-foreground">若評分等於</span>
                  <input
                    type="number"
                    min={0}
                    max={(question.config?.maxRating as number) ?? 10}
                    value={rule.selectedRating ?? 0}
                    onChange={(e) => updateRule(ruleIndex, { selectedRating: Number(e.target.value), selectedOptionId: undefined })}
                    className="w-16 rounded border border-input bg-background px-2 py-1 text-xs"
                  />
                </div>
              )}

              <div className="flex items-center gap-2">
                <span className="text-xs text-muted-foreground">則跳至</span>
                <select
                  value={rule.skipToEnd ? '__end__' : String(rule.skipToQuestionIndex ?? '')}
                  aria-label="跳題目標:題目"
                  onChange={(e) => {
                    if (e.target.value === '__end__') {
                      updateRule(ruleIndex, { skipToEnd: true, skipToQuestionIndex: undefined });
                    } else {
                      updateRule(ruleIndex, { skipToEnd: false, skipToQuestionIndex: Number(e.target.value) });
                    }
                  }}
                  className="rounded border border-input bg-background px-2 py-1 text-xs"
                >
                  {jumpTargets.map((target) => (
                    <option key={target.index} value={target.index}>
                      Q{target.index + 1} {target.title}
                    </option>
                  ))}
                  <option value="__end__">結束問卷</option>
                </select>
                <button type="button" onClick={() => removeRule(ruleIndex)} className="text-xs text-destructive hover:underline">
                  移除
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

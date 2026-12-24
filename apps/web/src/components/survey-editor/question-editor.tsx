'use client';

import { MAX_SURVEY_QUESTIONS, yesNoRuleValue } from '@/lib/editor-order';
import { useId, useMemo, useState, type SetStateAction } from 'react';
import { SECTION_COLORS, findOtherOption } from '@/lib/surveyjs-adapter';
import { optionKey, originalIndex, withOptionImage } from '@/lib/option-images';
import { type SurveyQuestion, type SkipLogicRule } from '@/hooks/use-surveys';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Checkbox } from '@/components/ui/checkbox';
import { ArrowDown, ArrowUp, LockKeyhole, Copy, GitBranch, PencilLine, Trash2 } from 'lucide-react';
import { ImageUploader } from './image-uploader';

import { metricLabels } from '../../../../../packages/shared-types/survey-fields';
import { AdvancedSettings } from './advanced-settings';
import { questionKind, typeGroups, type DisplayQuestionType } from './question-types';

const DEFAULT_MATRIX_COLUMNS = ['非常不同意', '不同意', '普通', '同意', '非常同意'];

interface QuestionEditorProps {
  siblings?: SurveyQuestion[];
  question: SurveyQuestion;
  index: number;
  onChange: (change: SetStateAction<SurveyQuestion>) => void;
  onRemove: () => void;
  onMove?: (from: number, to: number) => void;
  questionCount?: number;
  /** 複製此題（插入到本題下方，標題加「（複本）」供微調） */
  onDuplicate?: () => void;
  ratingSiblings?: Array<{ index: number; title: string }>;
  jumpTargets?: Array<{ index: number; title: string }>;
}

type ActiveTab = 'content' | 'logic';

// Imported options gain IDs on the first structural edit. Keep their original
// React keys so moving an option does not unmount its uploader mid-request.
// Object spreads retain the symbol, while draft and API JSON omit it.
export function QuestionEditor({
  siblings=[],
  question,
  index,
  onChange,
  onRemove,
  onMove,
  questionCount = 1,
  onDuplicate,
  ratingSiblings = [],
  jumpTargets = [],
}: QuestionEditorProps) {
  const [batch, setBatch] = useState('');
  const section = question.config?.sectionBreak as { name: string; description?: string; color?: string } | undefined;
  const [activeTab, setActiveTab] = useState<ActiveTab>('content');
  const { key: displayType, description, icon: TypeIcon } = questionKind(question);
  const metrics = metricLabels(question.config ?? {});
  const imageOption = displayType === 'image_choice' || displayType === 'image_multi';
  const hintId = useId();
  const images = (question.config?.imageUrls ?? []) as string[];
  const updateImage = (index: number, url: string) => {
    const option = question.options?.[index];
    if (!option) return;
    const key = optionKey(option, index);
    onChange(current => withOptionImage(current, key, url));
  };

  const rules = useMemo(() => {
    const raw = question.config?.skipLogic as Array<SkipLogicRule & { selectedOptionLabel?: string }> | undefined;
    if (!Array.isArray(raw)) return [];
    if (displayType === 'yes_no' || !question.options) return raw;
    // Bind imported label-only conditions before a rename can change their meaning.
    const options = question.options;
    return raw.map(rule => {
      if (rule.selectedOptionId || !rule.selectedOptionLabel) return rule;
      const matches = options.flatMap((option, i) =>
        option.label === rule.selectedOptionLabel ? [option.id ?? 'option-' + i] : []);
      if (matches.length !== 1) return rule;
      const next = { ...rule, selectedOptionId: matches[0] };
      delete next.selectedOptionLabel;
      return next;
    });
  }, [question.config, question.options, displayType]);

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
    onChange({
      ...question, options,
      ...(rules.length ? { config: { ...question.config, skipLogic: rules } } : {}),
    });
  };

  // Imported options can have positional IDs. Bind rules before positions change.
  const editOptions = (change: (items: NonNullable<SurveyQuestion['options']>) => NonNullable<SurveyQuestion['options']>) => {
    const ids = new Map<string, string>();
    const original = (question.options ?? []).map((o, i) => {
      const id = o.id ?? crypto.randomUUID();
      ids.set(o.id ?? 'option-' + i, id);
      return o.id == null ? { ...o, id, [originalIndex]: i } : { ...o, id };
    });
    const urls = new Map(original.map((o, i) => [o.id, images[i]]));
    const options = change(original).map((o, sortOrder) => ({ ...o, sortOrder }));
    const config = { ...question.config };
    if (imageOption) config.imageUrls = options.map(o => o.id && urls.get(o.id) || '');
    if (rules.length) config.skipLogic = rules.flatMap(rule => {
      if (!rule.selectedOptionId) {
        if ('selectedOptionLabel' in rule && !options.some(o => o.label === rule.selectedOptionLabel)) return [];
        return [rule];
      }
      const id = ids.get(rule.selectedOptionId);
      if (!id) return [rule];
      return options.some(o => o.id === id) ? [{ ...rule, selectedOptionId: id }] : [];
    });
    for (const key of ['minSelectedChoices', 'maxSelectedChoices']) {
      const limit = config[key];
      if (typeof limit === 'number' && limit > options.length) delete config[key];
    }
    onChange({ ...question, options, config });
  };

  const moveOption = (from: number, to: number) => editOptions(options => {
    options.splice(to, 0, ...options.splice(from, 1));
    return options;
  });

  const addLabels = (labels: string[], keepEmpty = false) => {
    if (labels.length > (keepEmpty ? 50 - (question.options?.length ?? 0) : remaining)) return;
    editOptions(items => [
      ...items.filter(o => keepEmpty || o.label.trim()),
      ...labels.map((label, sortOrder) => ({ label, id: crypto.randomUUID(), sortOrder })),
    ]);
    if (!keepEmpty) setBatch('');
  };
  const lines = batch.split(/\r?\n/).map(v => v.trim()).filter(Boolean);
  const remaining = 50 - (question.options ?? []).filter(o => o.label.trim()).length;
  const addOption = () => addLabels([''], true);

  const removeOption = (i: number) => editOptions(items => items.filter((_, idx) => idx !== i));
  const isChoiceType = question.type === 'single_choice' || question.type === 'multiple_choice';
  const isRatingLike = question.type === 'rating';
  const isNumeric = displayType === 'numeric';
  const isMatrix = question.type === 'matrix';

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
    const next: SkipLogicRule = jumpTargets.length
      ? { skipToQuestionIndex: jumpTargets[0].index } : { skipToEnd: true };
    if (isChoiceType) {
      const firstOption = question.options?.[0];
      next.selectedOptionId = displayType === 'yes_no' ? 'yes' : firstOption?.id ?? 'option-0';
    } else if (isRatingLike) {
      next.selectedRating = displayType === 'slider' ? Number(question.config?.scaleStart ?? 0)
        : displayType === 'nps' ? 9 : Math.min(3, Number(question.config?.maxRating ?? 5));
      next.ratingOperator = 'gte';
    } else if (metrics.length) {
      next.metric=0; next.threshold=1; next.ratingOperator='gte';
    } else if(displayType==='attachment') next.hasFile=true;
    else return;
    updateSkipLogic([...rules, next]);
  };

  const updateRule = (ruleIndex: number, patch: Partial<SkipLogicRule>) => {
    const next = rules.map((rule, idx) => (idx === ruleIndex ? { ...rule, ...patch } : rule));
    updateSkipLogic(next);
  };

  const removeRule = (ruleIndex: number) => {
    updateSkipLogic(rules.filter((_, idx) => idx !== ruleIndex));
  };

  const optionItems = displayType === 'yes_no'
    ? [{ value: 'yes', label: '是' }, { value: 'no', label: '否' }]
    : (question.options ?? []).map((option, optionIndex) => ({
      value: option.id ?? `option-${optionIndex}`,
      label: option.label || `選項 ${optionIndex + 1}`,
    }));

  const applyDisplayType = (nextType: DisplayQuestionType) => {
    const baseConfig = { ...(question.config ?? {}) } as Record<string, unknown>;
    if (nextType === displayType) return;
    const keepsChoices = ['dropdown', 'single_choice', 'multiple_choice', 'image_choice', 'image_multi'].includes(nextType)
      && isChoiceType && displayType !== 'yes_no' && displayType !== 'ranking';
    if (!isChoiceType || !['dropdown', 'single_choice', 'multiple_choice', 'image_choice', 'image_multi', 'ranking'].includes(nextType))
      delete baseConfig.shuffleOption;
    if (nextType === 'ranking' && baseConfig.isAttentionCheck) {
      delete baseConfig.isAttentionCheck;
      delete baseConfig.correctValue;
      delete baseConfig.kind;
    }
    if (!keepsChoices) delete baseConfig.skipLogic;
    for(const k of ['sourceIndex','items','total','omitFromDraft']) delete baseConfig[k];
    if(['allocation','price','attachment','carry','semantic','cascade','image_multi'].includes(nextType)){
      for(const k of ['isAttentionCheck','correctValue','kind']) delete baseConfig[k];
    }
    for (const key of ['imageUrls', 'step', 'minValue', 'maxValue', 'maxLength', 'matrix', 'scaleStart', 'maxRating', 'reverseOfIndex', 'minLabel', 'maxLabel'])
      delete baseConfig[key];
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

    if (nextType === 'matrix' || nextType === 'matrix_multi') {
      const existing = question.config?.matrix as { rows?: string[]; columns?: string[] } | undefined;
      onChange({
        ...question,
        type: 'matrix',
        options: undefined,
        config: {
          ...baseConfig,
          matrix: {
            ...(nextType === 'matrix_multi' ? { multiple: true } : {}),
            rows: existing?.rows?.length ? existing.rows : [''],
            columns: existing?.columns?.length ? existing.columns : [...DEFAULT_MATRIX_COLUMNS],
          },
        },
      });
      return;
    }
    // 切換到非矩陣題型時，移除矩陣設定避免殘留
    delete baseConfig.matrix;

    if (nextType === 'short' || nextType === 'date' || nextType === 'time' || nextType === 'numeric') {
      onChange({
        ...question,
        type: 'text',
        options: undefined,
        config: { ...baseConfig, inputType: nextType },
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
    const preset = typeGroups.flatMap(group => group.items).find(item => item.key === nextType)!;
    const config = { ...baseConfig, ...preset.config };
    const options = preset.value.endsWith('_choice')
      ? (question.options?.length ? question.options : ['', ''].map((label, sortOrder) => ({ id: crypto.randomUUID(), label, sortOrder })))
      : undefined;
    if (nextType === 'image_choice' || nextType === 'image_multi') config.imageUrls = options?.map((_,i) => images[i] ?? '');
    onChange({ ...question, type: preset.value, options, config });
  };

  return (
    <div className="rounded-lg border border-border bg-card p-3 sm:p-4 space-y-3 [&_select]:max-w-full [&_select]:min-w-0 [&_input]:max-w-full max-sm:[&_button:not([role=checkbox])]:min-h-11 max-sm:[&_input:not([type=checkbox])]:min-h-11 max-sm:[&_select]:min-h-11">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-sm font-semibold tabular-nums text-foreground">Q{index + 1}</span>
        <div className="relative min-w-0">
          <TypeIcon aria-hidden="true" className="pointer-events-none absolute left-3 top-3.5 size-4 text-primary" />
          <select
            id={`question-type-${index}`}
            aria-label={`第 ${index + 1} 題類型`}
            aria-describedby={hintId}
            value={displayType}
            onChange={(e) => applyDisplayType(e.target.value as DisplayQuestionType)}
            className="min-h-11 cursor-pointer rounded-lg border border-input bg-background pl-9 pr-2 text-base font-medium text-foreground hover:border-primary focus-visible:ring-2 focus-visible:ring-primary sm:text-sm"
          >
            {typeGroups.map(({ group, items }) => (
              <optgroup key={group} label={group}>
                {items.map(t => <option key={t.key} value={t.key}>{t.label}</option>)}
              </optgroup>
            ))}
          </select>
        </div>
        <label className="ml-auto flex min-h-11 cursor-pointer items-center gap-2 text-sm">
          <Checkbox checked={question.isRequired} onCheckedChange={v => updateField('isRequired', v === true)} />
          必填
        </label>
        <div className="flex flex-wrap items-center gap-1">
          {onMove && questionCount > 1 && (
            <div className="flex items-center border-r pr-1">
              <select className="min-h-11 rounded-md border border-input bg-background px-2 text-sm"
                aria-label={'移動第 ' + (index + 1) + ' 題至'} value=""
                onChange={event => onMove(index, Number(event.target.value))}>
                <option disabled value="">移至</option>
                {Array.from({ length: questionCount }, (_, i) =>
                  <option key={i} value={i} disabled={i === index}>第 {i + 1} 題</option>)}
              </select>
              <Button type="button" variant="ghost" size="icon" className="size-11"
                aria-label={`上移第 ${index + 1} 題`} title="上移題目" disabled={index === 0}
                onClick={() => onMove(index, index - 1)}>
                <ArrowUp aria-hidden="true" className="size-4" />
              </Button>
              <Button type="button" variant="ghost" size="icon" className="size-11"
                aria-label={`下移第 ${index + 1} 題`} title="下移題目" disabled={index === questionCount - 1}
                onClick={() => onMove(index, index + 1)}>
                <ArrowDown aria-hidden="true" className="size-4" />
              </Button>
            </div>
          )}
          {onDuplicate && (
            <Button type="button" variant="ghost" size="sm" className="min-h-11 gap-1 px-2" disabled={questionCount >= MAX_SURVEY_QUESTIONS} onClick={onDuplicate}>
              <Copy aria-hidden="true" className="size-4" />複製此題
            </Button>
          )}
          <Button type="button" variant="ghost" size="sm" className="min-h-11 gap-1 px-2" onClick={onRemove}>
            <Trash2 aria-hidden="true" className="size-4 text-destructive" />刪除
          </Button>
        </div>
      </div>

      {question.config?.isAttentionCheck === true && (
        <p className="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-900">
          <strong>反作弊檢核題</strong>
          {typeof question.config.correctValue === 'string' && <span> · 正解為「{question.config.correctValue}」</span>}
        </p>
      )}
      <p id={hintId} className="text-sm leading-5 text-muted-foreground">{description}</p>
      <div className="flex items-center gap-2 border-b border-border pb-2">
        <Button type="button" aria-pressed={activeTab === 'content'} onClick={() => setActiveTab('content')}
          variant={activeTab === 'content' ? 'default' : 'ghost'} className="min-h-11 gap-2">
          <PencilLine aria-hidden="true" className="size-4" />內容
        </Button>
        <Button type="button" aria-pressed={activeTab === 'logic'} onClick={() => setActiveTab('logic')}
          variant={activeTab === 'logic' ? 'default' : 'ghost'} className="min-h-11 gap-2">
          <GitBranch aria-hidden="true" className="size-4" />邏輯
        </Button>
      </div>

      {activeTab === 'content' && (
        <div className="flex flex-col gap-3">
          <Input
            type="text"
            value={question.title}
            onChange={(e) => updateField('title', e.target.value)}
            placeholder="題目文字"
            aria-label={'第 ' + (index + 1) + ' 題文字'}
            className="min-h-11"
          />
          <textarea
            value={question.description ?? ''}
            onChange={(e) => updateField('description', e.target.value || undefined)}
            placeholder="題目說明（選填）"
            rows={2}
            className="w-full rounded border border-input bg-background px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary"
          />

          <div className="rounded-lg border border-border bg-muted/20 p-3 text-sm">
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={!!section} onChange={e => {
                const next = { ...question.config };
                if (e.target.checked) next.sectionBreak = { name: index ? '新區段' : '第一頁', color: SECTION_COLORS[0] };
                else delete next.sectionBreak;
                patchConfig(next);
              }} />
              {index ? '從此題開始新頁' : '設定第一頁標題'}
            </label>
            {section && <div className="mt-2 grid gap-2">
              <input aria-label="頁面標題" maxLength={50} placeholder="頁面標題" value={section.name}
                onChange={e => patchConfig({ ...question.config, sectionBreak: { ...section, name: e.target.value } })}
                className="min-w-0 rounded border bg-background p-2" />
              <textarea aria-label="頁面說明" maxLength={200} rows={2} placeholder="頁面說明（選填）" value={section.description ?? ''}
                onChange={e => patchConfig({ ...question.config, sectionBreak: { ...section, description: e.target.value } })}
                className="min-w-0 rounded border bg-background p-2" />
              <div className="flex flex-wrap gap-2">{SECTION_COLORS.map((color, i) =>
                <button key={color} type="button" aria-label={'頁首顏色 ' + (i + 1)} aria-pressed={(section.color ?? SECTION_COLORS[0]) === color}
                  className="h-6 w-6 rounded-full aria-pressed:ring-2 aria-pressed:ring-offset-2"
                  style={{ backgroundColor: color }} onClick={() => patchConfig({ ...question.config, sectionBreak: { ...section, color } })} />)}</div>
            </div>}
          </div>
          {(displayType === 'short' || displayType === 'text') && (
            <label className="flex flex-wrap items-center gap-2 text-sm">字數上限
              <input type="number" min={1} max={5000} placeholder="5000" className="w-24 rounded border bg-background p-2"
                value={(question.config?.maxLength as number) ?? ''}
                onChange={e => patchConfig({ ...question.config, maxLength: e.target.value ? Number(e.target.value) : undefined })} />
            </label>
          )}
          {/* QUA-279: Question image */}
          <ImageUploader
            value={question.imageUrl}
            onChange={imageUrl => onChange(current => ({ ...current, imageUrl }))}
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

          {displayType === 'yes_no' && <p className="text-sm text-muted-foreground">固定選項為「是」和「否」，可分別設定跳題。</p>}
          <AdvancedSettings {...{question,index,siblings,onChange}} />
          {isChoiceType && displayType !== 'yes_no' && displayType !== 'carry' && (
            <div className="space-y-2 pl-2">
              {(question.options ?? []).map((opt, i) => (
                <div key={optionKey(opt, i)} className="flex flex-wrap items-center gap-2">
                  {imageOption && <div className="w-full space-y-2 rounded-md border p-2">
                    <ImageUploader compact label={'選項 ' + (i + 1) + ' 圖片'} value={images[i]}
                      onChange={url => updateImage(i, url ?? '')} />
                    <input type="url" aria-label={'選項 ' + (i + 1) + ' 圖片網址'} value={images[i] ?? ''}
                      placeholder="或貼上 HTTPS 圖片網址" maxLength={2048}
                      className="w-full min-w-0 rounded border border-input bg-background px-2 py-2 text-sm"
                      onChange={event => updateImage(i, event.target.value.trim())} />
                  </div>}
                  <span className="text-xs text-muted-foreground w-5">{i + 1}.</span>
                  <input
                    type="text"
                    value={opt.label}
                    onChange={(e) => updateOption(i, e.target.value)}
                    placeholder={`選項 ${i + 1}`}
                    className="min-w-0 flex-1 rounded border border-input bg-background px-2 py-1 text-sm"
                  />
                  <button type="button" aria-label={'上移選項 ' + (i + 1)} disabled={!i} className="min-h-11 min-w-9 rounded-md hover:bg-muted disabled:opacity-30" onClick={() => moveOption(i, i - 1)}>↑</button>
                  <button type="button" aria-label={'下移選項 ' + (i + 1)} disabled={i === (question.options?.length ?? 0) - 1} className="min-h-11 min-w-9 rounded-md hover:bg-muted disabled:opacity-30" onClick={() => moveOption(i, i + 1)}>↓</button>
                  <button type="button" aria-label={'刪除選項 ' + (i + 1)} onClick={() => removeOption(i)} className="text-xs text-muted-foreground hover:text-destructive">
                    X
                  </button>
                </div>
              ))}
              <button type="button" onClick={addOption} disabled={(question.options?.length ?? 0) >= 50} className="text-xs text-primary hover:underline disabled:opacity-50">
                + 新增選項
              </button>

              {displayType !== 'ranking' && !imageOption && displayType !== 'cascade' && <button type="button" className="ml-3 text-xs text-primary disabled:opacity-40"
                disabled={(question.options?.length ?? 0) >= 50 || !!findOtherOption(question.options ?? [])}
                onClick={() => addLabels(['其他（請填寫）'], true)}>＋ 其他（請填寫）</button>}
              <details className="text-sm">
                <summary className="cursor-pointer text-primary">批次加入選項</summary>
                <textarea className="mt-2 w-full rounded border bg-background p-2" rows={4} aria-label="每行一個選項"
                  placeholder="每行一個選項，保留現有內容並略過空行" value={batch} onChange={e => setBatch(e.target.value)} />
                <button type="button" disabled={!lines.length || lines.length > remaining} onClick={() => addLabels(lines)}
                  className="rounded bg-primary px-3 py-1 text-primary-foreground disabled:opacity-40">加入 {lines.length} 個選項</button>
                <span className="ml-2 text-xs">還可加入 {remaining} 項</span>
              </details>
              {(displayType === 'multiple_choice' || displayType === 'image_multi') && (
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
              {displayType === 'slider' && <div className="flex flex-wrap gap-3">
                {([['scaleStart', '最小值'], ['maxRating', '最大值'], ['step', '間距']] as const).map(([key, label]) =>
                  <label key={key} className="grid gap-1 text-sm">{label}
                    <input type="number" min={key === 'scaleStart' ? 0 : 1} max={100} step={1}
                      className="w-20 rounded border bg-background p-2" value={String(question.config?.[key] ?? '')}
                      onChange={event => patchConfig({ ...question.config, [key]: event.target.value === '' ? '' : Number(event.target.value) })} />
                  </label>)}
              </div>}
              {displayType === 'rating' && <div className="flex items-center gap-2">
                <label className="text-xs">起始分數 <select value={Number(question.config?.scaleStart ?? 1)}
                  onChange={e => patchConfig({ ...question.config, scaleStart: Number(e.target.value) })}>
                  <option value={0}>0</option><option value={1}>1</option>
                </select></label>
                <span className="text-xs text-muted-foreground">最大評分</span>
                <input
                  type="number"
                  min={2}
                  max={10}
                  value={(question.config?.maxRating as number) ?? 5}
                  onChange={(e) => patchConfig({ ...(question.config ?? {}), maxRating: Number(e.target.value) })}
                  className="w-16 rounded border border-input bg-background px-2 py-1 text-sm"
                />
              </div>}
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
              {displayType === 'rating' && ratingSiblings.length > 0 && (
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
                  aria-label="最小值" placeholder="不限" value={(question.config?.minValue as number) ?? ''}
                  onChange={(e) => patchConfig({ ...(question.config ?? {}), minValue: e.target.value ? Number(e.target.value) : undefined })}
                  className="w-20 rounded border border-input bg-background px-2 py-1 text-sm"
                />
                <span className="text-xs text-muted-foreground">最大值</span>
                <input
                  type="number"
                  aria-label="最大值" placeholder="不限" value={(question.config?.maxValue as number) ?? ''}
                  onChange={(e) => patchConfig({ ...(question.config ?? {}), maxValue: e.target.value ? Number(e.target.value) : undefined })}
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
              <LockKeyhole aria-hidden="true" size={16} strokeWidth={1.8} className="inline-block shrink-0 align-text-bottom" /> 個資加密題：填答者的文字回答會以 AES-256-GCM 加密後儲存。問卷方（你）在統計、匯出、AI 分析中都只會看到「已加密」佔位字串；僅平台超級管理員可解密查看。適用於姓名、電話、地址、身分證等敏感個資。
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
          {(isChoiceType || isRatingLike || metrics.length>0 || displayType==='attachment') && (
            <button type="button" onClick={addRule} className="text-xs text-primary hover:underline">
              + 新增跳題規則
            </button>
          )}

          {rules.length > 0 && <p className="text-xs text-muted-foreground">跳過中間題目，保留目標題。多條規則同時符合時，跳到最遠的目標。</p>}
          {rules.length === 0 && (
            <p className="text-xs text-muted-foreground">尚未設定跳題規則。</p>
          )}

          {rules.map((rule, ruleIndex) => (
            <div key={ruleIndex} className="rounded border border-border p-2 space-y-2">
              <div className="text-xs font-medium">規則 {ruleIndex + 1}</div>

              {displayType==='attachment' && <p className="text-sm">若已上傳圖片</p>}
              {metrics.length>0 && <div className="flex flex-wrap items-center gap-2 text-sm [&_select]:min-h-11">
                <select aria-label="跳題項目" value={rule.metric ?? ''} onChange={e=>updateRule(ruleIndex,{metric:Number(e.target.value)})}>
                  {metrics.map((label,i)=><option key={i} value={i}>{label}</option>)}
                </select>
                <select aria-label="比較方式" value={rule.ratingOperator} onChange={e=>updateRule(ruleIndex,{ratingOperator:e.target.value as SkipLogicRule['ratingOperator']})}>
                  <option value="gte">大於等於</option><option value="lte">小於等於</option><option value="eq">等於</option>
                </select>
                <input aria-label="跳題門檻" className="w-28 rounded border p-2" type="number" min={0} value={rule.threshold??''} onChange={e=>updateRule(ruleIndex,{threshold:e.target.value===''?undefined:Number(e.target.value)})}/>
              </div>}
              {isChoiceType && (
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs text-muted-foreground">{displayType === 'ranking' ? '若第一名為' : '若選項為'}</span>
                  <select
                    value={(displayType === 'yes_no'
                      ? yesNoRuleValue(question, rule)
                      : optionItems.find(item => item.value === rule.selectedOptionId)?.value) ?? ''}
                    onChange={(e) => updateRule(ruleIndex, { selectedOptionId: e.target.value, selectedRating: undefined })}
                    aria-label="跳題條件:選項"
                    className="rounded border border-input bg-background px-2 py-1 text-xs"
                  >
                    <option value="" disabled>請重新選擇條件</option>
                    {optionItems.map((item) => (
                      <option key={item.value} value={item.value}>
                        {item.label}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {isRatingLike && (
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs text-muted-foreground">若評分</span>
                  <select aria-label="評分比較方式" value={rule.ratingOperator ?? 'gte'}
                    onChange={e => updateRule(ruleIndex, { ratingOperator: e.target.value as SkipLogicRule['ratingOperator'] })}>
                    <option value="gte">大於等於</option><option value="eq">等於</option><option value="lte">小於等於</option>
                  </select>
                  <input
                    type="number"
                    aria-label="跳題評分" min={Number(question.config?.scaleStart ?? 1)}
                    max={(question.config?.maxRating as number) ?? 5}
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
                  <option value="" disabled>請重新選擇目標</option>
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

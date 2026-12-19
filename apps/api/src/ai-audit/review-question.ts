// Give pre-publication and background reviews the same respondent-facing fields.
// Never serialize the full config (e.g. answer keys, logic IDs, private metadata).
type ReviewConfig = {
  scaleStart?: number;
  maxRating?: number;
  step?: number;
  minLabel?: string;
  maxLabel?: string;
  matrix?: { multiple?: boolean; rows?: string[]; columns?: string[] };
  inputType?: string;
  encrypted?: boolean;
  renderAs?: string;
  variant?: string;
};

export function reviewQuestion(
  question: { type: string; title: string; config?: unknown },
  choices: { label: string }[],
  index: number,
) {
  const config = (question.config ?? {}) as ReviewConfig;
  const base = { index, title: question.title };
  if (question.type === 'rating') {
    return {
      ...base, type: config.variant === 'slider' || config.variant === 'nps' ? config.variant : 'rating',
      min: config.scaleStart ?? 1, max: config.maxRating ?? 5,
      ...(config.variant === 'slider' ? { step: config.step } : {}),
      minLabel: config.minLabel, maxLabel: config.maxLabel,
    };
  }
  if (question.type === 'matrix') {
    return {
      ...base, type: config.matrix?.multiple ? 'matrix_multi' : 'matrix',
      rows: config.matrix?.rows, columns: config.matrix?.columns,
    };
  }
  if (question.type === 'text') {
    return { ...base, type: config.encrypted ? 'encrypted' : config.inputType || 'text' };
  }
  if (config.variant === 'yes_no') return { ...base, type: 'yes_no', options: ['是', '否'] };
  return {
    ...base, type: config.variant === 'ranking' || config.variant === 'image_choice' ? config.variant
      : config.renderAs === 'dropdown' ? 'dropdown' : question.type,
    options: choices.map(o => o.label),
  };
}

export const REVIEW_FORMAT_HINT = '評分題已自動提供 min 到 max 的每個整數。矩陣題使用 rows 和 columns。排序題依序排列 options，圖片選擇題只提供選項標籤。NPS 固定 0 至 10 分，滑桿依 step 遞增。請勿把不適用的欄位判為缺漏。';

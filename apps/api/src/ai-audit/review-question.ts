// Give pre-publication and background reviews the same respondent-facing fields.
// Never serialize the full config (e.g. answer keys, logic IDs, private metadata).
type ReviewConfig = {
  scaleStart?: number;
  maxRating?: number;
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
      ...base, type: 'rating', min: config.scaleStart === 0 ? 0 : 1, max: config.maxRating ?? 5,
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
    ...base, type: config.renderAs === 'dropdown' ? 'dropdown' : question.type,
    options: choices.map(o => o.label),
  };
}

export const REVIEW_FORMAT_HINT = '評分題已自動提供 min 到 max 的每個整數。矩陣題使用 rows 和 columns。只有選擇題使用 options。請勿把不適用的欄位判為缺漏。';

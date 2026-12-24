// These variants use the existing answer columns. Numeric vectors are JSON arrays
// in the exact order of their labels, never an object keyed by user input.
const prices = ['太便宜，會懷疑品質', '便宜，物有所值', '偏貴，仍會考慮', '太貴，不會購買'];
const names = new Map(
  Object.entries({
    cascade: '巢狀選擇題',
    allocation: '總計分配題',
    carry: '重複核選題',
    attachment: '檔案上傳題',
    image_multi: '圖片複選題',
    semantic: '語意差異量表',
    price: '價格敏感度題',
  }),
);
const fieldName = (variant) => names.get(variant);
const metricLabels = (c) =>
  c.variant === 'price' ? prices : c.variant === 'allocation' && Array.isArray(c.items) ? c.items : [];
const splitPath = (label) => label.split(/[>＞]/).map((part) => part.trim());
function fieldError(q, index, questions) {
  const c = q.config || {};
  if (!fieldName(c.variant)) return;
  const options = (q.options || []).map((o) => o.label.trim());
  const expected =
    {
      cascade: 'single_choice',
      carry: 'multiple_choice',
      image_multi: 'multiple_choice',
      semantic: 'rating',
    }[c.variant] || 'text';
  if (q.type !== expected || c.encrypted || c.inputType || c.isAttentionCheck) return '題型設定不相容';
  if (
    expected.endsWith('_choice') &&
    (options.length < 2 || options.includes('') || new Set(options).size !== options.length)
  )
    return '請設定至少兩個不同的選項';
  if (c.variant === 'cascade') {
    const paths = options.map(splitPath);
    if (
      paths.some(
        (path) => path.length < 2 || path.length > 5 || path.includes('') || path.length !== paths[0].length,
      ) ||
      new Set(paths.map((p) => JSON.stringify(p))).size !== paths.length
    )
      return '每個選項請用 > 分隔 2 至 5 層，層數須一致且路徑不可重複';
  }
  if (c.variant === 'carry') {
    const source = questions[c.sourceIndex];
    if (
      !Number.isInteger(c.sourceIndex) ||
      c.sourceIndex < 0 ||
      c.sourceIndex >= index ||
      source?.type !== 'multiple_choice' ||
      ![undefined, 'image_multi'].includes(source.config?.variant) ||
      c.minSelectedChoices > 1 ||
      options.length !== source.options?.length ||
      options.some((label) => !source.options.some((o) => o.label.trim() === label))
    )
      return '請重新選取前面的複選來源題，同步選項';
  }
  if (
    c.variant === 'semantic' &&
    (c.scaleStart !== 1 ||
      ![5, 7].includes(c.maxRating) ||
      [c.minLabel, c.maxLabel].some((v) => typeof v !== 'string' || !v.trim() || v.length > 60) ||
      c.minLabel.trim() === c.maxLabel.trim())
  )
    return '請設定不同的量表兩端描述和 5 或 7 點量尺';
  if (
    c.variant === 'allocation' &&
    (!Number.isSafeInteger(c.total) ||
      c.total < 1 ||
      c.total > 1000000 ||
      !Array.isArray(c.items) ||
      c.items.length < 2 ||
      c.items.length > 15 ||
      c.items.some((v) => typeof v !== 'string' || !v.trim() || v.length > 60) ||
      new Set(c.items.map((v) => v.trim())).size !== c.items.length)
  )
    return '請設定 2 至 15 個不同項目，總計為 1 至 100 萬的整數';
  if (
    c.variant === 'attachment' &&
    (c.omitFromDraft !== true || questions.filter((v) => v.config?.variant === 'attachment').length > 1)
  )
    return '每份問卷限一題圖片檔案，且不儲存於草稿';
  if (expected === 'text' && c.maxLength != null) return '結構題不可設定文字上限';
}
function parseVector(c, text) {
  if (!text) return null;
  let values;
  try {
    values = JSON.parse(text);
  } catch {
    return null;
  }
  if (
    !Array.isArray(values) ||
    !values.length ||
    values.length !== metricLabels(c).length ||
    values.some((v) => !Number.isSafeInteger(v) || v < 0 || v > 1000000000)
  )
    return null;
  if (
    c.variant === 'price'
      ? values.some((v, i) => i > 0 && v < values[i - 1])
      : values.reduce((s, v) => s + v, 0) !== c.total
  )
    return null;
  return values;
}
function metricRule(c, r) {
  if (c.variant === 'attachment') return r?.hasFile === true;
  return (
    Number.isInteger(r?.metric) &&
    r.metric >= 0 &&
    r.metric < metricLabels(c).length &&
    ['gte', 'lte', 'eq'].includes(r.ratingOperator) &&
    Number.isSafeInteger(r.threshold) &&
    r.threshold >= 0 &&
    r.threshold <= (c.variant === 'price' ? 1000000000 : c.total)
  );
}
function metricMatch(c, r, text) {
  if (!metricRule(c, r)) return false;
  if (c.variant === 'attachment') return !!text;
  const n = parseVector(c, text)?.[r.metric];
  return (
    n != null &&
    (r.ratingOperator === 'gte'
      ? n >= r.threshold
      : r.ratingOperator === 'lte'
        ? n <= r.threshold
        : n === r.threshold)
  );
}
module.exports = { fieldName, metricLabels, splitPath, fieldError, parseVector, metricRule, metricMatch };

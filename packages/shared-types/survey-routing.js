// @ts-check
const { metricMatch } = require('./survey-fields');
// The browser, API and stored-response reviewer consume the same dependency-free evaluator.
/** @typedef {import('./survey-routing').Question} Question */
/** @typedef {import('./survey-routing').Answer} Answer */
/** @typedef {import('./survey-routing').BranchRule} Rule */
/** @param {Question} question */
function configFor(question) {
  return /** @type {{variant?: string, skipLogic?: unknown, sourceIndex?: number}} */ (question.config || {});
}

/** @param {Question} question */
function rulesFor(question) {
  const rules = configFor(question).skipLogic;
  return Array.isArray(rules) ? rules : [];
}

/** @param {Question} question */
function needsOptionLabels(question) {
  return (
    ['single_choice', 'multiple_choice'].includes(question.type) &&
    (configFor(question).variant === 'yes_no' ||
      rulesFor(question).some(
        (rule) => !rule?.selectedOptionId && typeof rule?.selectedOptionLabel === 'string',
      ))
  );
}

// Editor rules reference positions in the original survey, before randomization.
/** @type {typeof import('./survey-routing').applyEditorSkips} */
function applyEditorSkips(questions, answers, options, visible, logicRules = [], encryptedTriggers, skipped) {
  const ordered = [...questions].sort((a, b) => a.sortOrder - b.sortOrder);
  const positions = new Map(ordered.map((q, i) => [q.id, i]));
  /** @type {Map<string, Rule[]>} */
  const bySource = new Map();
  for (const rule of [...logicRules].sort((a, b) => a.sortOrder - b.sortOrder)) {
    const group = bySource.get(rule.triggerQuestionId) ?? [];
    group.push(rule);
    bySource.set(rule.triggerQuestionId, group);
  }

  // Both rule formats run in question order. A skipped source must not fire
  // even an is_empty rule, while a visible unanswered source still can.
  for (const [index, source] of ordered.entries()) {
    if (!visible.has(source.id)) continue;
    const cfg = configFor(source);
    if (cfg.variant === 'carry') {
      const origin = ordered[cfg.sourceIndex ?? -1];
      if (!origin || !visible.has(origin.id) || !answers.get(origin.id)?.selectedOptionIds?.length) {
        visible.delete(source.id);
        skipped?.add(source.id);
        continue;
      }
    }
    const answer = answers.get(source.id);
    for (const rule of bySource.get(source.id) ?? []) {
      const target = positions.get(rule.targetQuestionId);
      if (target === undefined || target === index) continue;
      const protectedTrigger = encryptedTriggers?.has(source.id);
      if (!protectedTrigger) {
        const ranking = configFor(source).variant === 'ranking';
        const matches = matchesCondition(rule, answer, ranking, source.type);
        if (rule.action === 'show' ? matches : !matches) continue;
      }
      // For encrypted triggers, rely on the visible answers saved at submission.
      /** @param {string} id */
      const hide = (id) => {
        if (protectedTrigger && answers.has(id)) return;
        visible.delete(id);
        if (rule.action === 'skip') skipped?.add(id);
      };
      if (rule.action === 'skip') {
        for (let i = Math.min(index, target) + 1; i < Math.max(index, target); i++) hide(ordered[i].id);
      } else {
        hide(rule.targetQuestionId);
      }
    }
    if (!answer) continue;
    for (const rule of rulesFor(source)) {
      if (!rule || typeof rule !== 'object') continue;
      let optionId = rule.selectedOptionId;
      if (configFor(source).variant === 'yes_no' && optionId !== 'yes' && optionId !== 'no') {
        const label =
          options.find((o) => o.questionId === source.id && o.id === optionId)?.label ??
          rule.selectedOptionLabel;
        optionId = label === '是' ? 'yes' : label === '否' ? 'no' : optionId;
      }
      if (
        !optionId &&
        rule.selectedOptionLabel &&
        ['single_choice', 'multiple_choice'].includes(source.type)
      ) {
        const matches = options.filter(
          (o) => o.questionId === source.id && o.label === rule.selectedOptionLabel,
        );
        if (matches.length !== 1) continue;
        optionId = matches[0].id;
      }
      const matched = source.type === "text" ? metricMatch(cfg, rule, answer.textAnswer) : optionId
        ? configFor(source).variant === 'ranking'
          ? answer.selectedOptionIds?.[0] === optionId
          : answer.selectedOptionIds?.includes(optionId)
        : typeof rule.selectedRating === 'number' &&
          answer.ratingValue !== undefined &&
          (rule.ratingOperator === 'eq'
            ? answer.ratingValue === rule.selectedRating
            : rule.ratingOperator === 'lte'
              ? answer.ratingValue <= rule.selectedRating
              : answer.ratingValue >= rule.selectedRating);
      const end = rule.skipToEnd ? ordered.length : rule.skipToQuestionIndex;
      if (
        !matched ||
        !Number.isInteger(end) ||
        end <= index + 1 ||
        (!rule.skipToEnd && end >= ordered.length)
      )
        continue;
      for (let i = index + 1; i < end; i++) {
        visible.delete(ordered[i].id);
        skipped?.add(ordered[i].id);
      }
    }
  }
}

/** @param {Rule} rule @param {Answer | undefined} answer @param {boolean} ranking @param {string} type */
function matchesCondition({ condition, value }, answer, ranking, type) {
  // A blank optional question may be sent with only its ID or omitted entirely.
  const filled =
    type === 'matrix'
      ? hasMatrixAnswer(answer?.textAnswer)
      : type === 'rating'
        ? typeof answer?.ratingValue === 'number'
        : type === 'text'
          ? !!answer?.textAnswer?.trim()
          : !!answer?.selectedOptionIds?.length;
  if (condition === 'is_empty') return !filled;
  if (condition === 'is_not_empty') return filled;
  if (!answer || !filled) return false;

  const { textAnswer, selectedOptionIds, ratingValue } = answer;
  // 「其他」的補充文字不能取代正式選項，排序題的條件只看第一名。
  const choices =
    Array.isArray(selectedOptionIds) && selectedOptionIds.length
      ? ranking
        ? selectedOptionIds.slice(0, 1)
        : selectedOptionIds
      : null;
  const numeric = value?.trim() ? Number(value) : NaN;
  if (condition === 'eq' || condition === 'neq') {
    const equal = choices
      ? value !== null && choices.includes(value)
      : typeof ratingValue === 'number'
        ? ratingValue === numeric
        : typeof textAnswer === 'string' && textAnswer === value;
    return condition === 'eq' ? equal : !equal;
  }
  if (condition === 'contains' || condition === 'not_contains') {
    const contains = choices
      ? value !== null && choices.includes(value)
      : typeof textAnswer === 'string' && textAnswer.includes(value ?? '');
    return condition === 'contains' ? contains : !contains;
  }
  if (typeof ratingValue !== 'number') return false;
  switch (condition) {
    case 'gt':
      return ratingValue > numeric;
    case 'gte':
      return ratingValue >= numeric;
    case 'lt':
      return ratingValue < numeric;
    case 'lte':
      return ratingValue <= numeric;
  }
}

/** @param {string | null | undefined} text */
function hasMatrixAnswer(text) {
  if (!text) return false;
  try {
    const rows = JSON.parse(text);
    return (
      !!rows &&
      typeof rows === 'object' &&
      !Array.isArray(rows) &&
      Object.values(rows).some((row) =>
        typeof row === 'string'
          ? !!row.trim()
          : row && typeof row === 'object' && !Array.isArray(row) && Object.values(row).includes(true),
      )
    );
  } catch {
    return false;
  }
}

module.exports = { applyEditorSkips, needsOptionLabels };

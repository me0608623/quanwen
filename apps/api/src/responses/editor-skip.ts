import type { SurveyLogicRule } from '../db/schema';

type Question = { id: string; type: string; config: unknown; sortOrder: number };
type Answer = { selectedOptionIds?: string[]; ratingValue?: number };
type Option = { id: string; questionId: string; label: string };

function rulesFor(question: Question) {
  const config = question.config as { skipLogic?: unknown } | null;
  return Array.isArray(config?.skipLogic) ? config.skipLogic : [];
}

export function needsOptionLabels(question: Question) {
  return (
    ['single_choice', 'multiple_choice'].includes(question.type) &&
    ((question.config as { variant?: string })?.variant === 'yes_no' ||
    rulesFor(question).some(
      (rule) => !rule?.selectedOptionId && typeof rule?.selectedOptionLabel === 'string',
    ))
  );
}

// Editor rules reference positions in the original survey, before randomization.
export function applyEditorSkips(
  questions: Question[],
  answers: Map<string, Answer>,
  options: Option[],
  visible: Set<string>,
) {
  const ordered = [...questions].sort((a, b) => a.sortOrder - b.sortOrder);
  for (const [index, source] of ordered.entries()) {
    const answer = answers.get(source.id);
    if (!answer || !visible.has(source.id)) continue;
    for (const rule of rulesFor(source)) {
      if (!rule || typeof rule !== 'object') continue;
      let optionId = rule.selectedOptionId;
      if ((source.config as { variant?: string })?.variant === 'yes_no' && optionId !== 'yes' && optionId !== 'no') {
        const label = options.find(o => o.questionId === source.id && o.id === optionId)?.label ?? rule.selectedOptionLabel;
        optionId = label === '是' ? 'yes' : label === '否' ? 'no' : optionId;
      }
      if (!optionId && rule.selectedOptionLabel && ['single_choice', 'multiple_choice'].includes(source.type)) {
        const matches = options.filter(
          (o) => o.questionId === source.id && o.label === rule.selectedOptionLabel,
        );
        if (matches.length !== 1) continue;
        optionId = matches[0].id;
      }
      const matched = optionId
        ? ((source.config as { variant?: string })?.variant === 'ranking'
          ? answer.selectedOptionIds?.[0] === optionId : answer.selectedOptionIds?.includes(optionId))
        : typeof rule.selectedRating === 'number' &&
          answer.ratingValue !== undefined &&
          (rule.ratingOperator === 'eq' ? answer.ratingValue === rule.selectedRating
            : rule.ratingOperator === 'lte' ? answer.ratingValue <= rule.selectedRating
            : answer.ratingValue >= rule.selectedRating);
      const end = rule.skipToEnd ? ordered.length : rule.skipToQuestionIndex;
      if (!matched || !Number.isInteger(end) || end <= index + 1 || (!rule.skipToEnd && end >= ordered.length)) continue;
      for (let i = index + 1; i < end; i++) visible.delete(ordered[i].id);
    }
  }
}

type LogicAnswer = {
  questionId: string;
  textAnswer?: string | null;
  selectedOptionIds?: unknown;
  ratingValue?: number | null;
};

function matchesCondition({ condition, value }: SurveyLogicRule, answer: LogicAnswer | undefined, ranking: boolean): boolean {
  if (condition === 'is_empty' || condition === 'is_not_empty') {
    const filled = !!answer?.textAnswer?.trim() || typeof answer?.ratingValue === 'number'
      || (Array.isArray(answer?.selectedOptionIds) && answer.selectedOptionIds.length > 0);
    return condition === 'is_empty' ? !filled : filled;
  }
  if (!answer) return false;

  const { textAnswer, selectedOptionIds, ratingValue } = answer;
  // 「其他」的補充文字不能取代正式選項，排序題的條件只看第一名。
  const choices = Array.isArray(selectedOptionIds) && selectedOptionIds.length
    ? ranking ? selectedOptionIds.slice(0, 1) : selectedOptionIds
    : null;
  const numeric = value?.trim() ? Number(value) : NaN;
  if (condition === 'eq' || condition === 'neq') {
    const equal = choices ? choices.includes(value)
      : typeof ratingValue === 'number' ? ratingValue === numeric
      : typeof textAnswer === 'string' && textAnswer === value;
    return condition === 'eq' ? equal : !equal;
  }
  if (condition === 'contains' || condition === 'not_contains') {
    const contains = choices ? choices.includes(value)
      : typeof textAnswer === 'string' && textAnswer.includes(value ?? '');
    return condition === 'contains' ? contains : !contains;
  }
  if (typeof ratingValue !== 'number') return false;
  switch (condition) {
    case 'gt': return ratingValue > numeric;
    case 'gte': return ratingValue >= numeric;
    case 'lt': return ratingValue < numeric;
    case 'lte': return ratingValue <= numeric;
  }
}

// Apply survey_logic_rules before editor skips, both at submission and during review.
export function applyLogicRules(
  questions: Question[],
  answers: LogicAnswer[],
  rules: SurveyLogicRule[],
  visible: Set<string>,
  encryptedTriggers?: Set<string>,
) {
  if (!rules.length) return;
  const byId = new Map(answers.map(a => [a.questionId, a]));
  const ordered = [...questions].sort((a, b) => a.sortOrder - b.sortOrder);
  const ids = ordered.map(q => q.id);
  const position = (rule: SurveyLogicRule) => ids.indexOf(rule.triggerQuestionId);
  for (const rule of [...rules].sort((a, b) => position(a) - position(b) || a.sortOrder - b.sortOrder)) {
    const { triggerQuestionId, targetQuestionId, action } = rule;
    const source = ordered[position(rule)];
    if (!source || !ids.includes(targetQuestionId) || !visible.has(triggerQuestionId)) continue;
    const protectedTrigger = encryptedTriggers?.has(triggerQuestionId);
    if (!protectedTrigger) {
      const ranking = (source.config as { variant?: string } | null)?.variant === 'ranking';
      const matches = matchesCondition(rule, byId.get(triggerQuestionId), ranking);
      if (action === 'show' ? matches : !matches) continue;
    }
    // Submission stores only visible answers and requires visible mandatory fields.
    // Never decrypt a trigger for review or compare its ciphertext with a rule.
    const hide = (id: string) => {
      if (!protectedTrigger || !byId.has(id)) visible.delete(id);
    };
    if (action !== 'skip') {
      hide(targetQuestionId);
      continue;
    }
    const start = ids.indexOf(triggerQuestionId);
    const end = ids.indexOf(targetQuestionId);
    if (start < 0 || end < 0) continue;
    for (let i = Math.min(start, end) + 1; i < Math.max(start, end); i++) hide(ids[i]);
  }
}

import type { SurveyQuestion, SkipLogicRule } from '@/hooks/use-surveys';

export const MAX_SURVEY_QUESTIONS = 50;

// sortOrder still refers to the original position until references have been rebased.
export function reindexQuestions(next: SurveyQuestion[]): SurveyQuestion[] {
  const position = (old: number) => next.findIndex(q => q.sortOrder === old);
  return next.map((question, sortOrder) => {
    const config = { ...question.config };
    if (Array.isArray(config.skipLogic)) {
      config.skipLogic = config.skipLogic.map((rule: SkipLogicRule) => {
        if (rule.skipToEnd || rule.skipToQuestionIndex == null) return rule;
        const target = position(rule.skipToQuestionIndex);
        // Force an explicit choice instead of silently routing to a different question.
        return { ...rule, skipToQuestionIndex: target > sortOrder ? target : undefined };
      });
    }
    if (config.variant === 'carry' && typeof config.sourceIndex === 'number') {
      const target=position(config.sourceIndex);
      if (config.sourceIndex<0 || target<0 || target>=sortOrder) delete config.sourceIndex;
      else config.sourceIndex=target;
    }
    if (typeof config.reverseOfIndex === 'number') {
      const target = position(config.reverseOfIndex);
      if (target < 0) delete config.reverseOfIndex;
      else config.reverseOfIndex = target;
    }
    return { ...question, sortOrder, config };
  });
}

export function moveQuestion(questions: SurveyQuestion[], from: number, to: number) {
  if (from === to || !questions[from] || !questions[to]) return questions;
  const reordered = [...questions];
  const [moved] = reordered.splice(from, 1);
  reordered.splice(to, 0, moved);
  return reindexQuestions(reordered);
}

// Resolve imported references before a copy receives new option IDs.
export function yesNoRuleValue(question: SurveyQuestion, rule: SkipLogicRule & { selectedOptionLabel?: string }) {
  const id = rule.selectedOptionId;
  if (id === 'yes' || id === 'no') return id;
  const label = id
    ? question.options?.find((o, i) => (o.id ?? 'option-' + i) === id)?.label
    : rule.selectedOptionLabel;
  return label === '是' ? 'yes' : label === '否' ? 'no' : undefined;
}

export function duplicateAt(questions: SurveyQuestion[], index: number) {
  const src = questions[index];
  if (!src || questions.length >= MAX_SURVEY_QUESTIONS) return questions;
  const config = { ...src.config };
  delete config.sectionBreak;
  const ids = new Map<string, string>();
  const options = src.options?.map((o, i) => {
    const id = crypto.randomUUID();
    ids.set(o.id ?? 'option-' + i, id);
    return { ...o, id };
  });
  if (Array.isArray(config.skipLogic)) {
    config.skipLogic = config.skipLogic.map((rule: SkipLogicRule) => {
      const id = config.variant === 'yes_no'
        ? yesNoRuleValue(src, rule)
        : rule.selectedOptionId && ids.get(rule.selectedOptionId);
      return id ? { ...rule, selectedOptionId: id } : { ...rule };
    });
  }
  const copy = { ...src, id: undefined, title: src.title && src.title + '（複本）', config, options, sortOrder: -1 };
  return reindexQuestions([...questions.slice(0, index + 1), copy, ...questions.slice(index + 1)]);
}

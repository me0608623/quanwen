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

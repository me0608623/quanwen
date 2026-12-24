import { customFields,invalidVector } from './advanced-fields';
import { Model, type Question, type QuestionMatrixDropdownModel, type QuestionMatrixModel } from 'survey-core';

// SurveyJS considers a partially filled matrix (even a single unchecked box)
// non-empty. Count required rows the same way as the submission validator.
export function isQuestionAnswered(q: Question) {
  if (q.isEmpty()) return false;
  const advanced=customFields.get(q)?.config;
  if (advanced && invalidVector(advanced,q.value)) return false;
  if (q.getType()==='imagepicker' && Array.isArray(q.value) && q.value.length<Number(advanced?.minSelectedChoices??1)) return false;
  const type = q.getType();
  if (type === 'ranking') {
    const choices = (q as import('survey-core').QuestionRankingModel).choices;
    if (!Array.isArray(q.value) || q.value.length !== choices.length) return false;
    const selected = new Set(q.value);
    return selected.size === choices.length && choices.every(choice => selected.has(choice.value));
  }
  if (type === 'checkbox') {
    const count = q.validators.find(v => v.getType() === 'answercountvalidator') as
      import('survey-core').AnswerCountValidator | undefined;
    if (count && q.value.length < count.minCount) return false;
  }
  if (typeof q.value === 'string' && !q.value.trim()) return false;
  if (type !== 'matrix' && type !== 'matrixdropdown') return true;
  const rows = (q as QuestionMatrixModel | QuestionMatrixDropdownModel).rows;
  const answered = (row: { value: string }) => {
    const cell = q.value?.[row.value];
    return type === 'matrixdropdown'
      ? Object.values(cell ?? {}).includes(true)
      : cell != null && cell !== '';
  };
  return q.isRequired ? rows.every(answered) : rows.some(answered);
}

// Number by original questionnaire order, even when a branch hides earlier
// questions. HTML page banners and videos do not have CSV columns.
export function questionNumbers(model: Model) {
  const questions = model.getAllQuestions().filter(q => q.getType() !== 'html');
  return new Map(questions.map((q, i) => [q.name, i + 1]));
}

export class QuestionnaireModel extends Model {
  constructor(json: ConstructorParameters<typeof Model>[0]) {
    super(json);
    const numbers = questionNumbers(this);
    this.onGetQuestionNumber.add((_, event) => {
      const original = numbers.get(event.question.name);
      if (original !== undefined) event.number = original + '.';
    });
  }

  setSubmissionState(readOnly: boolean, label: string) {
    this.readOnly = readOnly;
    this.completeText = label;
  }

  restoreAnswers(answers: Record<string, unknown>, page?: string) {
    this.data = answers;
    const target = page && this.visiblePages.find(p => p.name === page);
    if (target) this.currentPage = target;
  }

  // Count each visible top-level question once, not individual matrix cells.
  override getProgressInfo() {
    const fields = this.getAllQuestions(true).filter(q => q.getType() !== 'html');
    const answered = fields.filter(isQuestionAnswered);
    return {
      questionCount: fields.length,
      answeredQuestionCount: answered.length,
      requiredQuestionCount: fields.filter(q => q.isRequired).length,
      requiredAnsweredQuestionCount: answered.filter(q => q.isRequired).length,
    };
  }
}

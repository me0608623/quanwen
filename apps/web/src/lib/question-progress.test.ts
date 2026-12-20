import { expect, it } from 'vitest';
import { questionTypes, type DisplayQuestionType } from '@/components/survey-editor/question-types';
import { QuestionnaireModel } from './question-progress';
import { quanswenToSurveyJs } from './surveyjs-adapter';

const answers: Record<DisplayQuestionType, unknown> = {
  single_choice: 'a', multiple_choice: ['a', 'b'], image_choice: 'a', dropdown: 'b',
  ranking: ['b', 'a'], yes_no: false, short: '字', text: '作答內容', encrypted: '測試',
  numeric: 0, date: '2026-12-19', time: '00:00', rating: 3, nps: 0, slider: 0,
  matrix: { 服務: '好', 品質: '好' }, matrix_multi: { 服務: { 好: true }, 品質: { 好: true } },
};

it.each(questionTypes)('counts $key once, including after resume or clearing', entry => {
  const config = 'config' in entry ? entry.config : {};
  const model = new QuestionnaireModel(quanswenToSurveyJs({ title: '進度', questions: [{
    id: 'q', type: entry.value, title: entry.label, isRequired: true, sortOrder: 0,
    options: ['a', 'b'].map((id, sortOrder) => ({ id, sortOrder, label: id })),
    config: entry.value === 'matrix'
      ? { matrix: { rows: ['服務', '品質'], columns: ['好', '差'], multiple: entry.key === 'matrix_multi' } }
      : entry.key === 'multiple_choice' ? { minSelectedChoices: 2 } : config,
  }] }));
  const check = (n: number) => expect(model.getProgressInfo()).toEqual({
    questionCount: 1, answeredQuestionCount: n, requiredQuestionCount: 1, requiredAnsweredQuestionCount: n,
  });
  check(0);
  if (entry.key === 'multiple_choice') {
    model.setValue('q', ['a']);
    check(0);
  }
  model.restoreAnswers({ q: answers[entry.key] });
  check(1);
  model.clearValue('q');
  check(0);
  model.dispose();
});

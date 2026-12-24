import { expect, it } from 'vitest';
import { questionTypes, type DisplayQuestionType } from '@/components/survey-editor/question-types';
import { QuestionnaireModel } from './question-progress';
import { quanswenToSurveyJs } from './surveyjs-adapter';

const answers: Record<DisplayQuestionType, unknown> = {
  cascade: "a", carry: ["a"], image_multi: ["a", "b"], allocation: "[10,20,70]", price: "[1,2,3,4]", semantic: 4, attachment: "image",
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

import { buildFillModel } from './fill-model';
import { extractAnswers } from './surveyjs-adapter';
import type { PublicSurvey } from '@/hooks/use-responses';

function mixedForm(action: 'show' | 'hide' | 'skip' = 'hide') {
  const survey: Pick<PublicSurvey, 'title' | 'questions' | 'logicRules'> = {
    title: '混合分支',
    questions: [
      { id: 'start', title: '分流', sortOrder: 0, type: 'single_choice', isRequired: true, options: [],
        config: { variant: 'yes_no', skipLogic: [{ selectedOptionLabel: '否', skipToQuestionIndex: 2 }] } },
      { id: 'optional', title: '說明', sortOrder: 10, type: 'text', isRequired: false, options: [],
        config: { sectionBreak: { name: '補充' } } },
      { id: 'check', title: '檢核', sortOrder: 20, type: 'text', isRequired: true, options: [],
        config: { sectionBreak: { name: '確認' }, videoUrl: 'https://youtu.be/abcdefghijk' } },
      { id: 'last', title: '最後', sortOrder: 30, type: 'text', isRequired: true, options: [],
        config: { sectionBreak: { name: '結尾' } } },
    ],
    logicRules: [{ triggerQuestionId: 'optional', targetQuestionId: action === 'skip' ? 'last' : 'check',
      action, condition: action === 'show' ? 'is_not_empty' : 'is_empty', value: null, sortOrder: 0 }],
  };
  return {survey, model: buildFillModel(survey)};
}

it.each(['hide', 'show', 'skip'] as const)('混合規則 %s，略過來源後保留必填目的題，清掉隱藏答案與空頁', action => {
  const {survey, model} = mixedForm(action);
  const ids = () => model.getAllQuestions(true).filter(q => q.getType() !== 'html').map(q => q.name);
  model.setValue('start', true);
  expect(ids()).toEqual(['start', 'optional', 'last']);
  expect(model.visiblePages).toHaveLength(3);
  model.setValue('optional', '已填');
  expect(ids()).toEqual(['start', 'optional', 'check', 'last']);
  model.setValue('check', '暫存');
  model.setValue('optional', '');
  expect(ids()).not.toContain('check');
  expect(model.data).not.toHaveProperty('check');
  model.setValue('start', false);
  expect(ids()).toEqual(['start', 'check', 'last']);
  expect(model.getProgressInfo()).toMatchObject({ requiredQuestionCount: 3, requiredAnsweredQuestionCount: 1 });
  expect(model.visiblePages.map(p => p.name)).toEqual(['page1', 'section-check', 'section-last']);
  model.restoreAnswers({start: false, optional: '不應還原', check:'2'}, 'section-check');
  expect(model.currentPage.name).toBe('section-check');
  expect(model.data).not.toHaveProperty('optional');
  expect(extractAnswers(model.data, survey.questions.filter(q => ids().includes(q.id)))[1]).toEqual({ questionId: 'check', textAnswer: '2' });
  model.restoreAnswers({start:true,check:'舊答案'}, 'section-check');
  expect(model.data).not.toHaveProperty('check');
  expect(model.currentPage.name).not.toBe('section-check');
  expect(model.visiblePages).toHaveLength(3);
});

it('舊條件隱藏編輯器的跳至結尾來源，復原時不能連帶跳過後續必填', () => {
  const {survey} = mixedForm();
  survey.questions[1]={...survey.questions[1],type:'rating',config:{skipLogic:[{selectedRating:4,skipToEnd:true}]}};
  survey.logicRules=[{triggerQuestionId:'start',targetQuestionId:'optional',condition:'eq',value:'yes',action:'hide',sortOrder:0}];
  const model=buildFillModel(survey);
  model.restoreAnswers({start:true,optional:5});
  expect(model.getAllQuestions(true).filter(q=>q.getType()!=='html').map(q=>q.name)).toEqual(['start','check','last']);
  expect(model.data).not.toHaveProperty('optional');
});

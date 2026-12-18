import { expect, it } from 'vitest';
import 'survey-core/i18n/traditional-chinese';
import { QuestionnaireModel } from '@/lib/question-progress';
import { getAnswerPreview } from './sidebar-nav';

it('formatting a localized matrix preview preserves boolean cells and counts one question', () => {
  const m = new QuestionnaireModel({ elements: [
    { name: 'intro', type: 'html', html: '問卷' },
    { name: 'hidden', type: 'text', visible: false },
    { name: 'matrix', type: 'matrixdropdown', isRequired: true, rows: ['體驗'],
      columns: ['好', '普通', '差'].map(name => ({ name, cellType: 'boolean', renderAs: 'checkbox' })) },
  ] });
  m.locale = 'zh-tw';
  expect(m.getProgressInfo().questionCount).toBe(1);
  for (const value of [true, false, true]) {
    m.setValue('matrix', { 體驗: { 好: value } });
    expect(getAnswerPreview(m, 'matrix')).toContain('體驗');
    expect(m.getQuestionByName('matrix').value.體驗.好).toBe(value);
    expect(m.data.matrix.體驗.好).toBe(value);
  }
  expect(m.getProgressInfo().answeredQuestionCount).toBe(1);
  m.dispose();
});

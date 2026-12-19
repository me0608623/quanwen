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

it('keeps original CSV numbers across skipped pages and restores them when the answer changes', () => {
  const m = new QuestionnaireModel({ showQuestionNumbers: 'on', clearInvisibleValues: 'onHidden', pages: [
    { elements: [{ name: 'q1', type: 'radiogroup', choices: ['all', 'skip'] }] },
    { elements: [{ name: 'q2', type: 'text', visibleIf: "{q1} != 'skip'" }] },
    { elements: [{ type: 'html', name: 'section', html: '資料' }, { name: 'q3', type: 'text' }] },
  ] });
  m.setValue('q1', 'all');
  m.setValue('q2', 'hidden later');
  expect(m.getQuestionByName('q2').no).toBe('2.');
  m.setValue('q1', 'skip');
  expect(m.visiblePages).toHaveLength(2);
  expect(m.getQuestionByName('q3').no).toBe('3.');
  expect(m.getValue('q2')).toBeUndefined();
  expect(m.getProgressInfo()).toMatchObject({ questionCount: 2, answeredQuestionCount: 1 });
  m.setValue('q1', 'all');
  expect(m.getProgressInfo()).toMatchObject({ questionCount: 3, answeredQuestionCount: 1 });
  expect(m.getQuestionByName('q2').no).toBe('2.');
  expect(m.getQuestionByName('q3').no).toBe('3.');
  m.dispose();
});

it('does not count unchecked boxes or partial required matrices as complete', () => {
  const m = new QuestionnaireModel({ elements: [
    { type: 'matrix', name: 'single', isRequired: true, rows: ['A', 'B'], columns: ['甲', '乙'] },
    { type: 'matrixdropdown', name: 'multi', isRequired: true, rows: ['A', 'B'],
      columns: ['甲', '乙'].map(name => ({ name, cellType: 'boolean', renderAs: 'checkbox' })) },
  ] });
  m.setValue('single', { A: '甲' });
  m.setValue('multi', { A: { 甲: true, 乙: true }, B: { 乙: false } });
  expect(m.getProgressInfo().answeredQuestionCount).toBe(0);
  m.setValue('single', { A: '甲', B: '乙' });
  m.setValue('multi', { A: { 甲: true, 乙: true }, B: { 乙: true } });
  expect(m.getProgressInfo().answeredQuestionCount).toBe(2);
  m.setValue('multi', { A: { 甲: false }, B: { 乙: false } });
  expect(m.getProgressInfo().answeredQuestionCount).toBe(1);
  m.dispose();
});

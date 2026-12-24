import { describe, expect, it } from 'vitest';
import {
  firstCompletenessMessage,
  validateSurveyForPublish,
  validateSurveyQuestions,
} from './survey-completeness';

describe('validateSurveyQuestions', () => {
  it.each([
    { variant: 'image_choice', type: 'single_choice' },
    { variant: 'image_multi', type: 'multiple_choice' },
  ])('validates $variant image questions', ({ variant, type }) => {
    const base = {
      title: '圖片題',
      type,
      options: [{ label: 'A' }, { label: 'B' }],
      config: { variant, imageUrls: ['/uploads/a.png', '/uploads/b.png'] },
    };
    expect(validateSurveyQuestions([base])).toEqual([]);
    expect(validateSurveyQuestions([{ ...base, config: { variant, imageUrls: ['/uploads/a.png', '/uploads/b.png', '/uploads/c.png'] } }]).length).toBeGreaterThan(0);
    expect(validateSurveyQuestions([{ ...base, config: { variant, imageUrls: ['/uploads/a.png'] } }]).length).toBeGreaterThan(0);
    expect(validateSurveyQuestions([{ ...base, type: 'text' }]).length).toBeGreaterThan(0);
  });
  it('publishes imported yes/no questions with fixed choices but still validates their skip rules', () => {
    const check = (selectedOptionId: string) => validateSurveyForPublish({
      title: '匯入測試', questions: [{
        type: 'single_choice', title: '再次消費', options: [],
        config: { variant: 'yes_no', skipLogic: [{ selectedOptionId, skipToEnd: true }] },
      }],
    });
    expect(check('yes')).toEqual([]);
    expect(check('no')).toEqual([]);
    expect(check('deleted')).toEqual([expect.objectContaining({ message: expect.stringContaining('跳題選項') })]);
  });

  it('flags empty titles and thin choice options', () => {
    const issues = validateSurveyQuestions([
      { type: 'single_choice', title: '  ', options: [{ label: 'A' }] },
      { type: 'multiple_choice', title: 'Q2', options: [{ label: 'A' }, { label: '' }] },
    ]);
    expect(issues.some((i) => i.message.includes('題目標題'))).toBe(true);
    expect(issues.some((i) => i.message.includes('至少需要 2 個選項'))).toBe(true);
    expect(issues.some((i) => i.message.includes('選項 2'))).toBe(true);
  });

  it('rejects backwards or unreachable multi-select limits after removing options', () => {
    const q = { type: 'multiple_choice', title: '飲品', options: [{ label: 'A' }, { label: 'B' }] };
    expect(validateSurveyQuestions([{ ...q, config: { minSelectedChoices: 2, maxSelectedChoices: 1 } }])).toHaveLength(1);
    expect(validateSurveyQuestions([{ ...q, config: { maxSelectedChoices: 3 } }])).toHaveLength(1);
    expect(validateSurveyQuestions([{ ...q, config: { minSelectedChoices: 2, maxSelectedChoices: 2 } }])).toHaveLength(0);
  });

  it.each(['single_choice', 'multiple_choice'])('requires a valid explicit skip option ID for %s', type => {
    const check = (selectedOptionId?: string) => validateSurveyQuestions([{
      type, title: '飲品',
      options: [{ id: 'new', label: '茶' }, { id: 'coffee', label: '咖啡' }],
      config: { skipLogic: [{ selectedOptionId, selectedOptionLabel: '茶', skipToEnd: true }] },
    }]);
    expect(check('deleted')).toEqual([expect.objectContaining({
      questionIndex: 0, message: expect.stringContaining('跳題選項'),
    })]);
    expect(check('coffee')).toEqual([]);
    expect(check()).toEqual([]);
  });

  it('flags incomplete matrix rows/columns', () => {
    const issues = validateSurveyQuestions([
      {
        type: 'matrix',
        title: '矩陣',
        config: { matrix: { rows: [''], columns: ['同意'] } },
      },
    ]);
    expect(issues.some((i) => i.message.includes('量表選項'))).toBe(true);
    expect(issues.some((i) => i.message.includes('陳述'))).toBe(true);
  });

  it('passes a complete choice question', () => {
    expect(
      validateSurveyQuestions([
        {
          type: 'single_choice',
          title: '性別',
          options: [{ label: '男' }, { label: '女' }],
        },
      ]),
    ).toEqual([]);
  });
});

describe('validateSurveyForPublish', () => {
  it('requires title and questions', () => {
    const issues = validateSurveyForPublish({ title: '', questions: [] });
    expect(firstCompletenessMessage(issues)).toBe('請填寫問卷標題後再發布');
    expect(issues.some((i) => i.message.includes('至少需要一道題目'))).toBe(true);
  });

  it('skips question checks for external surveys', () => {
    expect(validateSurveyForPublish({ title: '外部', questions: [], isExternal: true })).toEqual([]);
  });
});

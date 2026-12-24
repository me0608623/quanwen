import { it, expect } from 'vitest';
import { CreateSurveyBaseSchema } from '../surveys/dto/create-survey.dto';
import { questionSummary } from './question-summary';
import { redactExportAnswer } from './redact-export-answer';
import { isProse } from './quality-audit.service';
import { validateAnswerFormat } from './answer-format';

const text = (config: Record<string, unknown>) => ({
  title: '選購偏好',
  type: 'text',
  config,
  isRequired: true,
});
const allocation = text({ variant: 'allocation', items: ['設計', '品質'], total: 100 });
const price = text({ variant: 'price' });
const attachment = text({ variant: 'attachment', omitFromDraft: true });
it('rejects malformed paths, inconsistent carry sources, repeated attachments and wrong variant types', () => {
  const options = (...labels: string[]) => labels.map((label, sortOrder) => ({ label, sortOrder }));
  const choice = { title: '選擇', type: 'multiple_choice', options: options('甲', '乙') };
  const carry = { ...choice, config: { variant: 'carry', sourceIndex: 0 } };
  const valid = (...questions: unknown[]) =>
    CreateSurveyBaseSchema.shape.questions.safeParse(questions).success;
  expect(valid(choice, carry, allocation, price, attachment)).toBe(true);
  expect(valid(carry, choice)).toBe(false);
  expect(valid(choice, { ...carry, options: options('甲', '丙') })).toBe(false);
  expect(
    valid({
      ...choice,
      config: { variant: 'cascade' },
      type: 'single_choice',
      options: options('臺北 > 中山', '高雄'),
    }),
  ).toBe(false);
  expect(valid(attachment, attachment)).toBe(false);
  expect(valid(text({ variant: 'attachment' }))).toBe(false);
  expect(valid(text({ variant: 'semantic' }))).toBe(false);
  expect(valid(text({ variant: 'allocation', items: ['甲', '甲'], total: 20 }))).toBe(false);
});
it('rejects malformed vectors, treats zero as data and never includes images in prose or exports', () => {
  for (const [q, input] of [
    [allocation, '[0,90]'],
    [price, '[10,null,30,40]'],
    [price, '[10,20,15,40]'],
    [allocation, '[-1,101]'],
  ] as const)
    expect(() => validateAnswerFormat(q, input)).toThrow();
  for (const q of [price, allocation, attachment]) expect(isProse(q)).toBe(false);
  const answers = ['[0,100]', '[50,50]', '[5,10]', '[]', null].map((textAnswer) => ({
    textAnswer,
    ratingValue: null,
    selectedOptionIds: null,
  }));
  expect(questionSummary(allocation, answers, [])).toMatchObject({
    totalAnswers: 2,
    metrics: [
      { mean: 25, median: 25 },
      { mean: 75, median: 75 },
    ],
  });
  expect(redactExportAnswer('data:image/png;base64,AAAA', attachment)).not.toContain('base64');
  expect(redactExportAnswer('[0,100]', allocation)).toBe('設計：0；品質：100');
  expect(redactExportAnswer('[10,20,25,30]', price)).toContain('太貴，不會購買：30');
});

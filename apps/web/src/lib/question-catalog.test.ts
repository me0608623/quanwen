import { describe, expect, it } from 'vitest';
import { questionTypes, questionKind } from '../components/survey-editor/question-types';
import type { SurveyQuestion } from '@/hooks/use-surveys';

const EXPECTED_KEYS = [
  'single_choice',
  'multiple_choice',
  'ranking',
  'image_choice',
  'dropdown',
  'yes_no',
  'short',
  'text',
  'encrypted',
  'numeric',
  'date',
  'time',
  'rating',
  'nps',
  'slider',
  'matrix',
  'matrix_multi',
  'cascade',
  'carry',
  'image_multi',
  'allocation',
  'price',
  'attachment',
  'semantic',
];

function buildQuestion(item: (typeof questionTypes)[number]): SurveyQuestion {
  const base = {
    type: item.value,
    title: item.key,
    sortOrder: 0,
    isRequired: true,
  };
  const withConfig =
    'config' in item ? { ...base, config: JSON.parse(JSON.stringify(item.config)) } : base;
  return JSON.parse(JSON.stringify(withConfig)) as SurveyQuestion;
}

describe('question catalog', () => {
  it('contains exactly 24 unique keys', () => {
    expect(questionTypes).toHaveLength(24);
    const keys = questionTypes.map((item) => item.key);
    expect(new Set(keys).size).toBe(24);
    expect([...keys].sort()).toEqual([...EXPECTED_KEYS].sort());
  });

  it.each(questionTypes.map((item) => [item.key, item] as const))(
    'classifies %s',
    (_key, item) => {
      const question = buildQuestion(item);
      expect(questionKind(question).key).toBe(item.key);
    },
  );
});

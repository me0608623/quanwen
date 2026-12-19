import { expect, it } from 'vitest';
import { reviewQuestion } from './review-question';

it('describes scales, matrices and actual choices without leaking the check key', () => {
  const describe = (type: string, config: unknown) =>
    reviewQuestion({ title: '範例', type, config }, [{ label: '南館' }, { label: '北館' }], 4);
  expect(describe('rating', { scaleStart: 0, maxRating: 10, minLabel: '低' }))
    .toEqual({ title: '範例', index: 4, type: 'rating', min: 0, max: 10, minLabel: '低' });
  expect(describe('rating', { variant: 'slider', scaleStart: 5, maxRating: 85, step: 5 }))
    .toMatchObject({ type: 'slider', min: 5, max: 85, step: 5 });
  expect(describe('single_choice', { variant: 'image_choice', imageUrls: ['private'] }))
    .toEqual({ title: '範例', index: 4, type: 'image_choice', options: ['南館', '北館'] });
  expect(describe('rating', null)).toMatchObject({ min: 1, max: 5 });
  expect(describe('matrix', { matrix: { rows: ['A'], columns: ['B'], multiple: true } }))
    .toEqual({ title: '範例', index: 4, type: 'matrix_multi', rows: ['A'], columns: ['B'] });
  expect(describe('single_choice', { renderAs: 'dropdown', isAttentionCheck: true, correctValue: '南館' }))
    .toEqual({ title: '範例', index: 4, type: 'dropdown', options: ['南館', '北館'] });
  expect(describe('single_choice', { variant: 'yes_no' })).toMatchObject({ options: ['是', '否'] });
  expect(describe('text', { encrypted: true }).type).toBe('encrypted');
  expect(describe('text', { inputType: 'numeric' }).type).toBe('numeric');
});

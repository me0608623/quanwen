import { describe, expect, it } from 'vitest';
import { findOtherOption, imageChoiceError } from './choice-policy';

type Opt = { label: string };

const opts: Opt[] = [
  { label: '其他' },
  { label: '其它' },
  { label: '其他（請說明）' },
  { label: '其它(請說明)：' },
  { label: '其他城市' },
  { label: '台北' },
];

const special = ['image_choice', 'image_multi', 'carry', 'ranking', 'cascade', 'yes_no'];

const normal = [
  { label: '其他' },
  { label: ' 其它(備註) ' },
  { label: '其他城市' },
  { label: 'A' },
];

describe('findOtherOption', () => {
  it('returns undefined for all 6 special variants', () => {
    for (const variant of special) {
      expect(findOtherOption(opts, variant)).toBeUndefined();
    }
    expect(findOtherOption(opts, undefined)).toEqual(opts[0]);
  });

  it('matches ordinary labels for non-special variants', () => {
    expect(findOtherOption(normal, 'single_choice')).toEqual(normal[0]);
    expect(findOtherOption(normal.slice(1), 'multiple_choice')).toEqual(normal[1]);
    expect(findOtherOption(normal, 'dropdown')).toBe(normal[0]);
  });

  it('never matches 其他城市', () => {
    expect(findOtherOption([{ label: '其他城市' }], 'short')).toBeUndefined();
  });
});

describe('imageChoiceError', () => {
  const base = { variant: 'image_multi', minSelectedChoices: 2, maxSelectedChoices: 3 };

  it('only applies to image_multi', () => {
    expect(imageChoiceError({ variant: 'image_choice' }, [])).toBeUndefined();
    expect(imageChoiceError({}, [1])).toBeUndefined();
  });

  it('leaves empty values to the required check', () => {
    expect(imageChoiceError(base, undefined)).toBeUndefined();
    expect(imageChoiceError(base, null)).toBeUndefined();
    expect(imageChoiceError(base, '')).toBeUndefined();
    expect(imageChoiceError(base, [])).toBeUndefined();
  });

  it('accepts a valid distinct selection', () => {
    expect(imageChoiceError(base, ['a', 'b'])).toBeUndefined();
    expect(imageChoiceError(base, ['a', 'b', 'c'])).toBeUndefined();
  });

  it('rejects out-of-range counts', () => {
    expect(imageChoiceError(base, ['a'])).toBe('請確認圖片選取數量');
    expect(imageChoiceError(base, ['a', 'b', 'c', 'd'])).toBe('請確認圖片選取數量');
  });

  it('rejects duplicates, non-arrays and blank entries', () => {
    expect(imageChoiceError(base, ['a', 'a'])).toBe('請確認圖片選取數量');
    expect(imageChoiceError(base, 'nope')).toBe('請確認圖片選取數量');
    expect(imageChoiceError(base, ['a', '  '])).toBe('請確認圖片選取數量');
    expect(imageChoiceError(base, ['a', 1])).toBe('請確認圖片選取數量');
  });

  it('defaults bounds to 1..50', () => {
    expect(imageChoiceError({ variant: 'image_multi' }, ['a'])).toBeUndefined();
    expect(imageChoiceError({ variant: 'image_multi' }, [])).toBeUndefined();
    const many = Array.from({ length: 51 }, (_, i) => String(i));
    expect(imageChoiceError({ variant: 'image_multi' }, many)).toBe('請確認圖片選取數量');
  });

  it('does not mutate inputs', () => {
    const config = { ...base };
    const value = ['a', 'b'];
    imageChoiceError(config, value);
    expect(config).toEqual(base);
    expect(value).toEqual(['a', 'b']);
  });
});

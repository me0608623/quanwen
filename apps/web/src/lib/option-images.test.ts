import { describe, it, expect } from 'vitest';
import { optionKey, originalIndex, withOptionImage } from './option-images';
import type { SurveyQuestion } from '@/hooks/use-surveys';

const a = { id: 'a', label: 'A', sortOrder: 0, [originalIndex]: 0 };
const b = { id: 'b', label: 'B', sortOrder: 1, [originalIndex]: 1 };

function q(type: SurveyQuestion['type'], opts?: typeof a[]): SurveyQuestion {
  return {
    type,
    title: 'T',
    sortOrder: 0,
    isRequired: false,
    ...(type === 'single_choice' ? { config: { variant: 'image_choice' } } : {}),
    ...(type === 'multiple_choice' ? { config: { variant: 'image_multi' } } : {}),
    options: opts,
  };
}

const key = (o: typeof a, i: number): string | number =>
  optionKey(o, i);

function single(o: typeof a): SurveyQuestion {
  const s = q('single_choice', [o]);
  return withOptionImage(s, key(o, 0), 'u.png');
}

function multi(o: typeof a): SurveyQuestion {
  const m = q('multiple_choice', [o]);
  return withOptionImage(m, key(o, 0), 'u.png');
}

function urls(s: SurveyQuestion): unknown {
  return (s.config as Record<string, unknown>).imageUrls;
}

function outOfOrder(o: typeof a): SurveyQuestion {
  const s = q('single_choice', [o, b]);
  return withOptionImage(withOptionImage(s, key(b, 1), 'second.png'), key(o, 0), 'first.png');
}

function cleared(o: typeof a): SurveyQuestion {
  const s = withOptionImage(q('single_choice', [o]), key(o, 0), 'u.png');
  return withOptionImage(s, key(o, 0), '');
}

function reordered(o: typeof a): SurveyQuestion {
  const s = withOptionImage(q('single_choice', [o]), key(o, 0), 'u.png');
  return withOptionImage({ ...s, options: [b, o], config: { ...s.config, imageUrls: ['v.png', ''] } }, key(o, 0), 'u.png');
}

describe('withOptionImage', () => {
  it('single_choice image_choice writes array', () => {
    expect(urls(single(a))).toEqual(['u.png']);
  });
  it('multiple_choice image_multi writes array', () => {
    expect(urls(multi(a))).toEqual(['u.png']);
  });
  it('reordered array maps by current order', () => {
    expect(urls(reordered(a))).toEqual(['v.png', 'u.png']);
  });
  it('deleted key does not match stale config', () => {
    const s = q('single_choice', [b]);
    expect(withOptionImage(s, key(a, 0), 'lost')).toBe(s);
    const dup = q('single_choice', [a, a]);
    expect(withOptionImage(dup, 0, 'lost')).toBe(dup);
  });
  it('wrong type untouched', () => {
    const t = q('rating', [a]);
    expect(withOptionImage(t, key(a, 0), 'u.png')).toEqual(t);
  });
  it('out-of-order uploads preserve both', () => {
    expect(urls(outOfOrder(a))).toEqual(['first.png', 'second.png']);
  });
  it('empty string clears', () => {
    expect(urls(cleared(a))).toEqual(['']);
  });
  it('invalid values default to empty string', () => {
    const s = q('single_choice', [a,b]);
    const bad = { ...s, config: { ...s.config, imageUrls: ['u.png', 5] } } as SurveyQuestion;
    expect(urls(withOptionImage(bad, key(a, 0), 'x.png'))).toEqual(['x.png', '']);
  });
  it('symbols omitted from JSON', () => {
    expect(key(a,1)).toBe(0);
    expect(JSON.parse(JSON.stringify(a))).toEqual({id:'a',label:'A',sortOrder:0});
  });
});

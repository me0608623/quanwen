import { describe, expect, it } from 'vitest';
import { paperTones, paperTone, paperVars } from './system';

describe('paperTone', () => {
  it('maps survey stats and product analysis to analysis', () => {
    expect(paperTone('/dashboard/surveys/u/stats?x')).toBe('analysis');
    expect(paperTone('/dashboard/surveys/u/stats/details')).toBe('analysis');
    expect(paperTone('/products/analysis')).toBe('analysis');
  });

  it('maps the dashboard root to dashboard', () => {
    expect(paperTone('/dashboard')).toBe('dashboard');
  });

  it('maps task and share detail routes to response', () => {
    expect(paperTone('/tasks/123')).toBe('response');
    expect(paperTone('/s/abc')).toBe('response');
  });

  it('maps task lists to tasks', () => {
    expect(paperTone('/tasks/history')).toBe('tasks');
    expect(paperTone('/tasks/drafts')).toBe('tasks');
    expect(paperTone('/tasks')).toBe('tasks');
    expect(paperTone('/unfinished')).toBe('tasks');
  });

  it('maps section roots to their own tone', () => {
    expect(paperTone('/mutual')).toBe('mutual');
    expect(paperTone('/shop')).toBe('shop');
    expect(paperTone('/wallet')).toBe('wallet');
    expect(paperTone('/earnings')).toBe('wallet');
  });

  it('falls back to brand', () => {
    expect(paperTone('/shopper')).toBe('brand');
    expect(paperTone('/dashboardx')).toBe('brand');
    expect(paperTone('/unknown')).toBe('brand');
  });

  it('ignores query strings, hashes and trailing slashes', () => {
    expect(paperTone('/dashboard/surveys/u/stats?x=1#top')).toBe('analysis');
    expect(paperTone('/tasks/drafts/#top')).toBe('tasks');
    expect(paperTone('/shop/')).toBe('shop');
    expect(paperTone('/dashboard/')).toBe('dashboard');
  });
});

describe('paperVars', () => {
  it('exposes the resolved tone as css custom properties', () => {
    expect(paperVars('/dashboard')).toStrictEqual({
      '--sheet-ink': '#174672',
      '--sheet-wash': '#dcebf4',
    });
  });
});

describe('paperTones', () => {
  it('pairs the response tone with ink and wash', () => {
    expect(paperTones.response).toStrictEqual(['#304443', '#f7f6f1'] as const);
  });
});

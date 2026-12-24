import { describe, expect, it } from 'vitest';
import { WatchEdges } from './watch-edges';

describe('WatchEdges', () => {
  it('detects edges, dedups, recovers, and copies', () => {
    const w = new WatchEdges();
    expect(w.active()).toEqual([]);
    expect(w.setActive('queue', true)).toBe('queue:on');
    expect(w.setActive('queue', true)).toBeNull();
    expect(w.setActive('high', true)).toBe('high:on');
    expect(w.setActive('queue', false)).toBe('queue:off');
    expect(w.setActive('queue', false)).toBeNull();
    const copy = w.active();
    expect(copy).toEqual(['high']);
    copy.push('growing');
    expect(w.active()).toEqual(['high']);
    expect(w.setActive('queue', true)).toBe('queue:on');
    expect(w.active()).toEqual(['high', 'queue']);
    expect(new WatchEdges().active()).toEqual([]);
  });
});

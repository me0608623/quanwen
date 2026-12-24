import { describe, expect, it } from 'vitest';
import { ResourceWindow } from './resource-window';

const fill = (w: ResourceWindow, count: number, rss: number, waiting = 0): void => {
  for (let i = 0; i < count; i += 1) w.observe(rss, waiting);
};

describe('ResourceWindow', () => {
  it('stays null during warmup and needs 3 samples for flags', () => {
    const w = new ResourceWindow();
    expect(w.snapshot()).toEqual({
      samples: 0,
      rssMiB: null,
      waiting: null,
      growing: false,
      congested: false,
      high: false,
    });
    const s = w.observe(430, 3);
    expect(s).toEqual({
      samples: 1,
      rssMiB: 430,
      waiting: 3,
      growing: false,
      congested: false,
      high: false,
    });
  });

  it('rolls over keeping the latest 30 samples', () => {
    const w = new ResourceWindow();
    for (let i = 0; i < 40; i += 1) w.observe(i, 0);
    const s = w.snapshot();
    expect(s.samples).toBe(30);
    expect(s.rssMiB).toBe(39);
  });

  it('ignores invalid input atomically', () => {
    const w = new ResourceWindow();
    w.observe(10, 1);
    expect(w.observe(Number.NaN, 0).samples).toBe(1);
    expect(w.observe(Number.POSITIVE_INFINITY, 0).samples).toBe(1);
    expect(w.observe(Number.NEGATIVE_INFINITY, 0).samples).toBe(1);
    expect(w.observe(-1, 0).samples).toBe(1);
    expect(w.observe(50, Number.NaN).samples).toBe(1);
    expect(w.observe(50, -1).samples).toBe(1);
    expect(w.snapshot()).toMatchObject({ samples: 1, rssMiB: 10, waiting: 1 });
  });

  it('flags sustained high memory but not spikes', () => {
    const w = new ResourceWindow();
    w.observe(430, 0);
    w.observe(100, 0);
    w.observe(430, 0);
    expect(w.snapshot().high).toBe(false);
    fill(w, 2, 500);
    expect(w.snapshot().high).toBe(true);
    w.observe(100, 0);
    expect(w.snapshot().high).toBe(false);
  });

  it('flags congestion only when the last 3 waits are positive', () => {
    const w = new ResourceWindow();
    fill(w, 2, 100, 1);
    expect(w.snapshot().congested).toBe(false);
    w.observe(100, 1);
    expect(w.snapshot().congested).toBe(true);
    w.observe(100, 0);
    expect(w.snapshot().congested).toBe(false);
  });

  it('detects growth only across a full window of rising decade minima', () => {
    const w = new ResourceWindow();
    fill(w, 10, 200);
    fill(w, 10, 250);
    fill(w, 9, 300);
    expect(w.snapshot().growing).toBe(false);
    w.observe(300, 0);
    expect(w.snapshot().growing).toBe(true);
  });

  it('does not flag growth on flat decades or dips', () => {
    const flat = new ResourceWindow();
    fill(flat, 10, 200);
    fill(flat, 10, 200);
    fill(flat, 10, 260);
    expect(flat.snapshot().growing).toBe(false);

    const dip = new ResourceWindow();
    fill(dip, 10, 200);
    for (let i = 0; i < 10; i += 1) dip.observe(i === 0 ? 100 : 250, 0);
    fill(dip, 10, 300);
    expect(dip.snapshot().growing).toBe(false);
  });

  it('recovers once pressure subsides', () => {
    const w = new ResourceWindow();
    fill(w, 3, 500, 5);
    expect(w.snapshot()).toMatchObject({ high: true, congested: true });
    fill(w, 3, 100, 0);
    expect(w.snapshot()).toMatchObject({
      samples: 6,
      rssMiB: 100,
      waiting: 0,
      high: false,
      congested: false,
      growing: false,
    });
  });
});

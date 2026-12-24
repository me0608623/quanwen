import { describe, expect, it } from 'vitest';
import { reach } from './reach';
const row = (views: number, open = 1) => ({ views, open });

describe('reach', () => {
  it('alerts only when every threshold holds and never mutates input', () => {
    const rows = [row(20), row(5), row(5), row(1), row(1), row(2)];
    const before = JSON.stringify(rows);
    expect(reach(rows)).toEqual({ surveys: 6, underserved: 3, topShare: 25 / 34, alert: true });
    expect(JSON.stringify(rows)).toBe(before);
    expect(reach([row(9), row(9), row(9), row(9), row(1), row(1)])).toMatchObject({ topShare: 18 / 38, underserved: 2, alert: false });
    expect(reach([row(20), row(1), row(1), row(1), row(1)])).toMatchObject({ topShare: 20 / 24, alert: false });
    expect(reach([row(30), row(5), row(5), row(5), row(5)])).toMatchObject({ topShare: 0.6, underserved: 0, alert: false });
  });
  it('drops invalid rows, handles zero views, and exposes aggregates only', () => {
    expect(reach([row(0), row(0), row(0), row(0), row(0)])).toEqual({ surveys: 5, underserved: 5, topShare: null, alert: false });
    expect(reach(Array.from({ length: 5 }, () => row(4, 0)))).toBeNull();
    expect(reach([row(1), row(2), row(3), row(4), row(-1), row(2, 0), row(1.5), row(Infinity), row(NaN)])).toBeNull();
    const r = reach([row(20), row(5), row(5), row(1), row(1)]);
    expect(Object.keys(r!).sort()).toEqual(['alert', 'surveys', 'topShare', 'underserved']);
  });
});

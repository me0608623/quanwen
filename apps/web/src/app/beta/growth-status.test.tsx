import { describe, expect, it } from 'vitest';
import { render } from '@testing-library/react';
import { GrowthStatus, type GrowthData } from './growth-status';
const base: GrowthData = { since: '2025-01-01', until: '2025-01-30', firstDay: '2025-01-01', retention: [null, { eligible: 5, returned: 1 }, { eligible: 0, returned: 0 }], distribution: { surveys: 10, underserved: 3, topShare: 0.45, alert: false }, arms: [] };
const text = (data: GrowthData) => render(<GrowthStatus data={data} />).container.textContent ?? '';
const arms = (m: number): GrowthData['arms'] => [{ arm: 'A', members: 6, seen: 10, clicks: 2, valid: 1 }, { arm: 'B', members: m, seen: 4, clicks: 0, valid: 0 }];
describe('GrowthStatus', () => {
  it('null 與 eligible 0 為樣本不足，1/5 為 20.0%，0/5 為 0.0%', () => {
    const t1 = text({ ...base, retention: [null, { eligible: 5, returned: 1 }, { eligible: 0, returned: 0 }] });
    expect([t1.includes('樣本不足'), t1.includes('20.0%')]).toEqual([true, true]);
    const t2 = text({ ...base, retention: [{ eligible: 0, returned: 0 }, null, null], distribution: { surveys: 10, underserved: 3, topShare: null, alert: false } });
    expect([t2.includes('樣本不足'), t2.includes('0.0%')]).toEqual([true, false]);
    expect(text({ ...base, retention: [{ eligible: 5, returned: 0 }, null, null] })).toContain('0.0%');
  });
  it('兩組皆滿 5 人才顯示 A/B 與比率', () => {
    expect(text({ ...base, arms: arms(4) })).not.toContain('原排序');
    const t = text({ ...base, arms: arms(7) });
    expect([t.includes('原排序'), t.includes('優先低曝光急件'), t.includes('10.0%')]).toEqual([true, true, true]);
  });
  it('僅 alert 時顯示曝光集中警告', () => {
    const dist = { surveys: 10, underserved: 3, topShare: 0.45, alert: true };
    expect([text({ ...base, distribution: dist }).includes('警告'), text(base).includes('警告')]).toEqual([true, false]);
  });
});

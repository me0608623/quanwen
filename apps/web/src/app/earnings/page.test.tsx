import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import EarningsPage from './page';

vi.mock('@/hooks/use-wallet', () => ({
  useEarningsSummary: () => ({ data: {
    totalEarned: 300, thisMonth: 100, pendingRewards: 0, bySurvey: [],
    monthly: [{ month: '2026-12', amount: 100 }, { month: '2026-11', amount: 200 }],
  } }),
  usePointsSummary: () => ({ data: { balance: 400, thisMonth: 500 } }),
}));

describe('收益與積分兌換', () => {
  it('依月份排序、按相對收益顯示長條，從積分區直接選用積分', () => {
    const html = renderToStaticMarkup(<EarningsPage />);
    expect(html).toContain('300 問幣');
    expect(html).not.toMatch(/NT\$|新台幣|提領/);
    expect(html).toContain('href="/shop?payment=points"');
    expect(html.indexOf('2026/11')).toBeLessThan(html.indexOf('2026/12'));
    expect(html).toContain('width:100%');
    expect(html).toContain('width:50%');
  });
});

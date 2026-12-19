import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { CampaignReport, Overview, type Campaign } from './performance';
import type { Account } from './enterprise';

afterEach(cleanup);
const counts = { impressions: 8, clicks: 4, cost: 3, conversions: 1, charged: 3, reach: 6 };
const ad: Campaign = {
  id: '1', surveyId: 'q', url: null, headline: '問卷', brand: '書房', copy: '', active: false, dailyLimit: 1,
  placement: 'both', enterpriseId: 'e', budget: 5, unitPrice: 1, spent: 3, deliveries: 10,
  metrics: { total: counts, list: counts },
};
const account: Account = {
  balance: 100, unitPrice: 1, enterprise: {
    id: 'e', name: '書房', status: 'approved', reason: null, createdAt: '', reviewedAt: null,
    registration: '12345678', website: 'https://example.com', contact: 'ads@example.com',
  },
};

it('weights total CTR by impressions but only includes survey clicks in conversion rate', () => {
  const brand = { ...ad, id: '2', surveyId: null, metrics: { total: { ...counts, impressions: 12, conversions: 0 } } };
  const { rerender } = render(<Overview ads={[ad, brand]} />);
  expect(screen.getByText('40%')).toBeTruthy();
  expect(screen.getByText('25%')).toBeTruthy();
  rerender(<Overview ads={[brand]} />);
  expect(screen.getAllByText('—')).toHaveLength(2);
  rerender(<Overview ads={[{ ...ad, metrics: {} }]} />);
  expect(screen.getAllByText('—')).toHaveLength(2);
  rerender(<Overview ads={[{ ...ad, metrics: { total: { ...counts, conversions: 0 } } }]} />);
  expect(screen.getByText('0%')).toBeTruthy();
});

it('requires confirmation with remaining budget, and blocks expired certification or exhausted funds', () => {
  const toggle = vi.fn();
  const report = (row = ad, data = account) => <CampaignReport ad={row} account={data} busy={false} toggle={toggle} />;
  const { rerender } = render(report());
  fireEvent.click(screen.getByText('啟用投放'));
  expect(screen.getByText(/最多再扣 2 點/)).toBeTruthy();
  expect(toggle).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText('確認投放'));
  expect(toggle).toHaveBeenCalledWith(ad);
  rerender(report({ ...ad, enterpriseId: 'old' }));
  expect(screen.queryByText('啟用投放')).toBeNull();
  rerender(report({ ...ad, spent: 5 }));
  expect(screen.getByText(/預算已用完/)).toBeTruthy();
  rerender(report(ad, { ...account, balance: 0 }));
  expect(screen.getByText(/點數不足/)).toBeTruthy();
});

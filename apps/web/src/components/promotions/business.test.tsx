import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { vi, it, expect, afterEach } from 'vitest';
import { Blob as NodeBlob } from 'node:buffer';
import { api } from '@/lib/api';
import { CalculatorBody } from './pricing';
import { price, shopResult, platformResult, type Plan } from './plan-math';
import { BusinessPdf } from './business-pdf';
import { Retention } from '@/app/admin/operations/retention';

vi.mock('@/lib/api', () => ({ api: { get: vi.fn() } }));
afterEach(() => {
  vi.restoreAllMocks();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});
const standard: Plan = { tier: 'standard', unitReward: 10, days: 14, ceiling: null, fee: 1 };
const critical: Plan = { tier: 'critical', unitReward: 18, days: 1, ceiling: 5000, fee: 2 };
const scenario = { target: 50, valid: 40, fullTerm: true };
const display = (component: React.ReactNode) =>
  render(<QueryClientProvider client={new QueryClient()}>{component}</QueryClientProvider>);
it('distinguishes pass-through, fee, variable costs, refunds and break-even counts', () => {
  const q = price(standard, scenario);
  expect(q).toMatchObject({ reserve: 550, net: 440, refund: 110 });
  expect(shopResult(q, 8, 150, 70, 10)).toMatchObject({ gross: 560, after: 120, breakEven: 7 });
  expect(shopResult(q, 0, 0, 0, 0)).toMatchObject({ rate: null, breakEven: null });
  expect(platformResult(q, 40, 10, 1)).toMatchObject({ gross: -10, rate: -25, requiredFee: 2 });
  const guarantee = price(critical, scenario);
  expect(guarantee).toMatchObject({ net: 0, refund: 1000, subsidy: 800 });
  expect(platformResult(guarantee, 40, 0, 0).gross).toBe(-720);
  expect(price(critical, { ...scenario, fullTerm: false })).toMatchObject({
    net: 800,
    refund: 200,
    subsidy: 0,
  });
  expect(price(critical, { ...scenario, valid: 50 }).refund).toBe(0);
  expect(price(critical, { ...scenario, target: 251 }).blocked).toBe(true);
  expect(price(critical, { ...scenario, target: 250 }).blocked).toBe(false);
});
it('updates the seller estimate locally and hides invalid results', async () => {
  vi.mocked(api.get).mockResolvedValue({ data: [standard, critical] });
  display(<CalculatorBody admin={false} />);
  await screen.findByText('7 張');
  fireEvent.click(screen.getByRole('button', { name: /超急/ }));
  expect(screen.getByText('0 張')).toBeTruthy();
  fireEvent.change(screen.getByLabelText('預計有效份數'), { target: { value: '51' } });
  expect(screen.getByRole('alert').textContent).toContain('不得超過目標');
  expect(screen.queryByText('0 張')).toBeNull();
  expect(api.get).toHaveBeenCalledTimes(1);
});
it('loads scoped candidates and only downloads a real PDF response', async () => {
  const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  vi.stubGlobal('URL', { createObjectURL: vi.fn(() => 'blob:test'), revokeObjectURL: vi.fn() });
  vi.mocked(api.get)
    .mockResolvedValueOnce({ data: [{ id: 'trial', trial: true, published: '2026-10-01', title: '測試' }] })
    .mockResolvedValueOnce({ data: new NodeBlob(['oops'], { type: 'application/pdf' }) })
    .mockResolvedValueOnce({ data: new NodeBlob(['%PDF-1.7'], { type: 'application/pdf' }) });
  display(<BusinessPdf id="company" />);
  const btn = await screen.findByRole('button', { name: '下載成效報告' });
  expect(screen.queryByText(/全部一般活動/)).toBeNull();
  fireEvent.click(btn);
  await screen.findByRole('alert');
  expect(click).not.toHaveBeenCalled();
  fireEvent.click(btn);
  await waitFor(() => expect(click).toHaveBeenCalledTimes(1));
  expect(api.get).toHaveBeenLastCalledWith(
    '/promotions/business/report.pdf',
    expect.objectContaining({ params: { survey: 'trial' }, responseType: 'blob' }),
  );
});
it('renders weighted rates and distinguishes an immature cohort from zero retention', async () => {
  const data = {
    since: '2026-08-14',
    until: '2026-10-08',
    active: 5,
    returning: 2,
    totals: { members: 3, n1: 3, d1: 1, n7: 2, d7: 0, n30: 0, d30: 0, week: 1 },
    buckets: [],
  };
  vi.mocked(api.get).mockResolvedValue({ data });
  display(<Retention id="admin" />);
  await screen.findByText('33.3%');
  expect(screen.getByText('0.0%')).toBeTruthy();
  expect(screen.getByText('尚無可評估者')).toBeTruthy();
  fireEvent.change(screen.getByLabelText('留存週數'), { target: { value: '26' } });
  await waitFor(() =>
    expect(api.get).toHaveBeenLastCalledWith('/admin/operations/retention', { params: { weeks: 26 } }),
  );
});

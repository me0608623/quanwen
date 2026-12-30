import { cleanup, render, fireEvent, screen } from '@testing-library/react';
import { afterEach, beforeEach, it, expect, vi } from 'vitest';
import { ScratchOptions, scratchStroke, supportsScratch, validStyle } from './scratch-card';
import { ReceiptCard } from './scratch-receipt';
import type { MyResponseRecord } from '@/hooks/use-responses';

vi.mock('@/hooks/use-responses', () => ({ useMyResponses: vi.fn() }));
beforeEach(() => {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
const row: MyResponseRecord = {
  rewardPoints: 25,
  creditedPoints: 15,
  rewardStatus: 'paid',
  responseId: 'test',
  surveyId: 's',
  surveyTitle: 'test',
  status: 'rewarded',
  rewardMode: 'fixed',
  scratchCard: 'jade',
};
it('computes coverage for sparse pointer events, independently of repetition and direction', () => {
  const grid = new Uint8Array(560);
  const a = { x: 0, y: 48 },
    b = { x: 640, y: 48 };
  const first = scratchStroke(grid, a, b);
  expect(first).toBeGreaterThan(20);
  expect(first).toBeLessThan(45);
  for (let i = 0; i < 50; i++) expect(scratchStroke(grid, b, a)).toBe(first);
  expect(scratchStroke(grid, { x: 0, y: 144 }, { x: 640, y: 144 })).toBeGreaterThanOrEqual(45);
});
it('uses only the actual credited amount and never initiates payment when opening', () => {
  render(<ReceiptCard row={row} />);
  fireEvent.click(screen.getByText('直接揭曉'));
  expect(screen.getByRole('status').textContent).toContain('問幣已入帳 15 問幣');
  expect(screen.queryByText('再試一次')).toBeNull();
});
it('never labels pending funds as credited', () => {
  render(<ReceiptCard row={{ ...row, status: 'submitted', rewardStatus: 'review' }} />);
  fireEvent.click(screen.getByText('直接揭曉'));
  expect(screen.getByRole('status').textContent).toContain('預計回饋 25 問幣');
  expect(screen.queryByText(/已入帳/)).toBeNull();
});
it('does not show an award for ineligible, withheld, unconfirmed or unsupported results', () => {
  for (const patch of [
    { rewardPoints: 0 },
    { rewardMode: 'lottery' },
    { status: 'rejected' },
    { status: 'pending_review' },
    { rewardStatus: 'held' },
    { rewardStatus: null },
    { creditedPoints: null },
    { scratchCard: 'invalid' },
  ] as Partial<MyResponseRecord>[]) {
    const view = render(<ReceiptCard row={{ ...row, ...patch }} />);
    expect(view.container.innerHTML).toBe('');
    view.unmount();
  }
  expect(supportsScratch('fixed', 20, 'https://example.org')).toBe(false);
  expect(validStyle('red')).toBe(false);
});
it('supports optional preview, change and reset without a canvas context', () => {
  const onChange = vi.fn();
  const view = render(<ScratchOptions style="jade" amount={0} onChange={onChange} />);
  fireEvent.click(screen.getByText('玫瑰金箔'));
  expect(onChange).not.toHaveBeenCalled();
  view.rerender(<ScratchOptions style="jade" amount={10} onChange={onChange} />);
  fireEvent.click(screen.getByText('直接揭曉'));
  fireEvent.click(screen.getByText('再試一次'));
  expect(screen.getByText('直接揭曉')).toBeTruthy();
  fireEvent.click(screen.getByText('玫瑰金箔'));
  expect(onChange).toHaveBeenCalledWith('rose');
  fireEvent.click(screen.getByText('直接顯示'));
  expect(onChange).toHaveBeenLastCalledWith(undefined);
});

import { BonusReceipt } from './scratch-receipt';
import { credited } from '@/lib/reader-journal';
import { pool } from '@/lib/card-levels';
it('combines a separately funded card with actual earnings once and reveals the same result', () => {
  const item = { ...row, cardPrize: { tier: 1, amount: 11 } };
  expect(pool([1, 2, 3, 4, 5, 6]).cost).toBe(3785);
  expect(credited(item)).toBe(26);
  render(<BonusReceipt row={item} />);
  expect(screen.getByText(/青銅卡/)).toBeTruthy();
  fireEvent.click(screen.getByText('直接揭曉'));
  expect(screen.getByText('已揭曉')).toBeTruthy();
  expect(credited(item)).toBe(26);
});

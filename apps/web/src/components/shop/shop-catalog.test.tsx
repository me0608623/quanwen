import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SESSION_OWNER } from '@/lib/token';
import { finishOrder, openOrder, recordPending, uncertainResult } from '@/lib/voucher-order';
import { ShopCatalog } from './shop-catalog';

const mutate = vi.hoisted(() => vi.fn());
vi.mock('@/hooks/use-wallet', () => ({ useWallet: () => ({ data: { cashBalance: 60, pointsBalance: 500 } }) }));
vi.mock('@/hooks/use-shop', () => ({
  useShopItems: () => ({ data: [
    { id: 'a', name: '飲品券', category: 'voucher_starbucks', costCoins: 50, costPoints: 100 },
    { id: 'b', name: '餐券', category: 'voucher_general', costCoins: 100, costPoints: 200 },
  ] }),
  useRedeem: () => ({ mutate, reset: vi.fn() }),
}));

afterEach(() => { cleanup(); mutate.mockClear(); sessionStorage.clear(); localStorage.removeItem(SESSION_OWNER); });

describe('選擇商城扣款方式', () => {
  it('餘額篩選依照選定單位即時更新', () => {
    render(<ShopCatalog />);
    expect(screen.getByText('還差 40 問幣')).toBeTruthy();
    expect(screen.getByText('或 100 積分')).toBeTruthy();
    fireEvent.click(screen.getByText('只看可兌換'));
    expect(screen.queryByText('餐券')).toBeNull();
    fireEvent.click(screen.getByText('可用積分'));
    expect(screen.getByText('或 50 問幣')).toBeTruthy();
    expect(screen.getByText('餐券')).toBeTruthy();
  });

  it('組合搜尋與品牌篩選，無結果可清除並回到搜尋欄', () => {
    render(<ShopCatalog />);
    const input = screen.getByRole('searchbox', { name: '搜尋禮券' });
    fireEvent.change(input, { target: { value: 'coffee' } });
    expect(screen.getByText('共 1 項')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '通用禮券' }));
    expect(screen.getByText('沒有符合條件的商品')).toBeTruthy();
    fireEvent.click(screen.getByText('清除篩選'));
    expect(screen.getAllByRole('article')).toHaveLength(2);
    expect(document.activeElement).toBe(input);
    fireEvent.change(input, { target: { value: 'xyz' } });
    fireEvent.keyDown(input, { key: 'Escape' });
    expect(screen.getByText('共 2 項')).toBeTruthy();
  });

  it('精簡版排序與篩選後，確認視窗維持正確的品項與積分價格', () => {
    render(<ShopCatalog compact initialPayment="points" showHeader={false} />);
    fireEvent.change(screen.getByRole('combobox', { name: '商品排序' }), { target: { value: 'descending' } });
    expect(screen.getAllByRole('article')[0].getAttribute('aria-label')).toBe('餐券');
    fireEvent.click(screen.getByRole('button', { name: '通用禮券' }));
    fireEvent.click(screen.getByText('立即兌換'));
    const dialog = within(screen.getByRole('dialog'));
    expect(dialog.getByText('200 積分')).toBeTruthy();
    fireEvent.click(dialog.getByRole('button', { name: '確認兌換' }));
    expect(mutate).toHaveBeenCalledWith(expect.objectContaining({ itemId: 'b', payment: 'points', expectedCost: 200, requestId: expect.any(String) }), expect.anything());
  });

  it.each([['coins', 50, '10 問幣'], ['points', 100, '400 積分']] as const)(
    '%s 確認後才送出選定單位與價格', (payment, expectedCost, remaining) => {
      render(<ShopCatalog initialPayment={payment} />);
      fireEvent.click(screen.getAllByText('立即兌換')[0]);
      const dialog = within(screen.getByRole('dialog'));
      expect(dialog.getByText(remaining)).toBeTruthy();
      expect(mutate).not.toHaveBeenCalled();
      fireEvent.click(dialog.getByRole('button', { name: '確認兌換' }));
      expect(mutate).toHaveBeenCalledWith(expect.objectContaining({ itemId: 'a', payment, expectedCost, requestId: expect.any(String) }), expect.anything());
    },
  );
});

it('遺失回應後重新打開同一筆兌換會沿用識別碼，完成後可重新購買', () => {
  localStorage.setItem(SESSION_OWNER, 'user-a');
  const order = openOrder('a', 'coins', 50);
  recordPending(order);
  expect(uncertainResult(new Error('offline'))).toBe(true);
  expect(uncertainResult({ response: { status: 503 } })).toBe(true);
  expect(uncertainResult({ response: { status: 409 } })).toBe(false);
  render(<ShopCatalog />);
  fireEvent.click(screen.getAllByText('立即兌換')[0]);
  fireEvent.click(screen.getByText('重試同一筆兌換'));
  expect(mutate.mock.calls[0][0]).toEqual({ ...order, retry: true });
  expect(openOrder('a', 'points', 50).requestId).not.toBe(order.requestId);
  expect(openOrder('a', 'coins', 60).requestId).not.toBe(order.requestId);
  localStorage.setItem(SESSION_OWNER, 'user-b');
  expect(openOrder('a', 'coins', 50).requestId).not.toBe(order.requestId);
  expect(() => recordPending(order)).toThrow('重新登入');
  localStorage.setItem(SESSION_OWNER, 'user-a');
  finishOrder(order);
  expect(openOrder('a', 'coins', 50).requestId).not.toBe(order.requestId);
});

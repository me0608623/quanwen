import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ShopCatalog } from './shop-catalog';

const mutate = vi.hoisted(() => vi.fn());
vi.mock('@/hooks/use-wallet', () => ({ useWallet: () => ({ data: { cashBalance: 60, pointsBalance: 500 } }) }));
vi.mock('@/hooks/use-shop', () => ({
  CATEGORY_LABEL: { voucher_general: '通用' },
  useShopItems: () => ({ data: [
    { id: 'a', name: '飲品券', category: 'voucher_general', costCoins: 50, costPoints: 100 },
    { id: 'b', name: '餐券', category: 'voucher_general', costCoins: 100, costPoints: 200 },
  ] }),
  useRedeem: () => ({ mutate, reset: vi.fn() }),
}));

afterEach(() => { cleanup(); mutate.mockClear(); });

describe('選擇商城扣款方式', () => {
  it('餘額篩選依照選定單位即時更新', () => {
    render(<ShopCatalog />);
    expect(screen.getByText('還差 40 問幣')).toBeTruthy();
    fireEvent.click(screen.getByText('只看可兌換'));
    expect(screen.queryByText('餐券')).toBeNull();
    fireEvent.click(screen.getByText('可用積分'));
    expect(screen.getByText('餐券')).toBeTruthy();
  });

  it.each([['coins', 50, '10 問幣'], ['points', 100, '400 積分']] as const)(
    '%s 確認後才送出選定單位與價格', (payment, expectedCost, remaining) => {
      render(<ShopCatalog initialPayment={payment} />);
      fireEvent.click(screen.getAllByText('立即兌換')[0]);
      const dialog = within(screen.getByRole('dialog'));
      expect(dialog.getByText(remaining)).toBeTruthy();
      expect(mutate).not.toHaveBeenCalled();
      fireEvent.click(dialog.getByRole('button', { name: '確認兌換' }));
      expect(mutate).toHaveBeenCalledWith({ itemId: 'a', payment, expectedCost }, expect.anything());
    },
  );
});

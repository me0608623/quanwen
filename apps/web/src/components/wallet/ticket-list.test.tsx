import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { rewardNote, transactionAmount, wenCoins } from '@/lib/rewards';
import { TicketList, ticketState, type TicketRecord } from './ticket-list';

afterEach(cleanup);

const now = Date.now();
const soon = new Date(now + 86400000).toISOString();
const sample: TicketRecord = {
  id: 'first', issuer: '品牌', title: '飲品折扣', code: 'DEMO-SECRET',
  status: 'active', expiresAt: soon, detail: '問卷贈券',
};

describe('問幣顯示與票券', () => {
  it('分開顯示問幣與積分，舊獎勵備註可讀', () => {
    expect(wenCoins(1280)).toBe('1,280 問幣');
    expect(rewardNote('已收到 NT$ 1,280')).toBe('已收到 1,280 問幣');
    expect(transactionAmount('coin_spend', 50)).toBe('50 問幣');
    expect(transactionAmount('points_spend', 100)).toBe('100 積分');
  });

  it('到期瞬間失效，已使用狀態保留，無效期限不顯示券碼', () => {
    expect(ticketState(sample, Date.parse(soon))).toBe('expired');
    expect(ticketState({ status: 'used', expiresAt: soon }, Date.parse(soon))).toBe('used');
    expect(ticketState({ status: 'active', expiresAt: 'invalid' }, now)).toBe('expired');
  });

  it('企業券預設隱藏，出示後也不能自行核銷', () => {
    const mark = vi.fn();
    const code = 'QW-0123456789ABCDEF4321';
    render(<TicketList now={now} markUsed={mark} tickets={[{...sample, code}]} />);
    expect(screen.queryByText(code)).toBeNull();
    fireEvent.click(screen.getByText('顯示券碼'));
    expect(screen.getByText(code)).toBeTruthy();
    expect(screen.queryByText('標記已使用')).toBeNull();
    fireEvent.click(screen.getByText('隱藏'));
    expect(screen.queryByText(code)).toBeNull();
    expect(mark).not.toHaveBeenCalled();
  });

  it('即期券優先、遮蔽券碼、標記前需再次確認', async () => {
    const mark = vi.fn().mockResolvedValue(undefined);
    render(<TicketList now={now} markUsed={mark} tickets={[
      { ...sample, id: 'second', title: '無期限', expiresAt: null }, sample,
      { ...sample, id: 'old', title: '舊券', expiresAt: new Date(now).toISOString() },
    ]} />);
    const first = within(screen.getAllByRole('article')[0]);
    expect(first.getByText('即將到期')).toBeTruthy();
    expect(screen.queryByText(sample.code!)).toBeNull();
    fireEvent.click(first.getByText('顯示券碼'));
    expect(first.getByText(sample.code!)).toBeTruthy();
    fireEvent.click(first.getByText('標記已使用'));
    fireEvent.click(first.getByText('取消'));
    expect(mark).not.toHaveBeenCalled();
    fireEvent.click(first.getByText('標記已使用'));
    fireEvent.click(first.getByText('確認已使用'));
    await first.findByText('顯示券碼');
    expect(mark).toHaveBeenCalledWith('first');
    fireEvent.click(screen.getByText('已失效 1'));
    expect(screen.getByText('舊券')).toBeTruthy();
    expect(screen.queryByText('顯示券碼')).toBeNull();
    expect(screen.queryByText(sample.code!)).toBeNull();
  });
});

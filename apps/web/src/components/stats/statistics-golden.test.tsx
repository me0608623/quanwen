import { fireEvent, render, screen, within } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { CrossTabPanel } from './cross-tab-panel';
import { ChoiceSummary, NumberSummary } from './question-summary';
import { percentage, probability } from './stat-format';
vi.mock('@/hooks/use-analytics', () => ({ useCrossTab: vi.fn() }));

const sample = {
  questionA: { id: 'a', title: '地區' },
  questionB: { id: 'b', title: '圖片' },
  rows: ['北', '南', '未選'],
  cols: ['圖一', '圖二', '未選'],
  matrix: [
    [3, 1, 0],
    [0, 3, 0],
    [0, 0, 0],
  ],
  cramersV: 0.75,
};

it('交叉表依完整配對切換人數、列和欄百分比，空白分母與 0% 分開', () => {
  render(<CrossTabPanel data={sample} />);
  expect(screen.getByText(/完整配對 7 份/)).toBeTruthy();
  const rows = screen.getAllByRole('row');
  const values = (index: number) =>
    within(rows[index])
      .getAllByRole('cell')
      .map((c) => c.textContent);
  expect(values(1)).toEqual(['3', '1', '0', '4']);
  expect(values(4)).toEqual(['3', '4', '0', '7']);
  fireEvent.click(screen.getByRole('button', { name: '列百分比' }));
  expect(values(1)).toEqual(['75%', '25%', '0%', '4']);
  expect(values(3)).toEqual(['—', '—', '—', '0']);
  fireEvent.click(screen.getByRole('button', { name: '欄百分比' }));
  expect(values(1)).toEqual(['100%', '25%', '—', '4']);
  expect(values(2)).toEqual(['0%', '75%', '—', '3']);
});
it('遮蔽後相同的標籤不覆蓋另一格，沒有配對時不顯示假的零', () => {
  const { rerender } = render(<CrossTabPanel data={{ ...sample, cols: ['遮蔽', '遮蔽', '未選'] }} />);
  expect(screen.getAllByText('遮蔽')).toHaveLength(2);
  rerender(
    <CrossTabPanel
      data={{
        ...sample,
        matrix: [
          [0, 0, 0],
          [0, 0, 0],
          [0, 0, 0],
        ],
        cramersV: null,
      }}
    />,
  );
  expect(screen.getByText('尚無可比較的配對。')).toBeTruthy();
  expect(screen.queryByRole('table')).toBeNull();
});
it('選取率分母為作答人數，數值統計呈現並列眾數及母體標準差', () => {
  render(
    <>
      <ChoiceSummary
        data={[
          { optionId: 'a', label: '甲', count: 3 },
          { optionId: 'b', label: '乙', count: 3 },
          { optionId: 'c', label: '丙', count: 2 },
        ]}
        answered={4}
        multiple
      />
      <NumberSummary
        summary={{ count: 8, min: 1, max: 5, mean: 3, median: 3, modes: [2, 3, 4], stddev: 1.224744871 }}
      />
    </>,
  );
  expect(screen.getAllByText('75%')).toHaveLength(2);
  expect(screen.getByText('50%')).toBeTruthy();
  expect(screen.getByText('2、3、4')).toBeTruthy();
  expect(screen.getByText('1.22')).toBeTruthy();
  expect(percentage(0, 0)).toBe('—');
  expect(percentage(1, 3)).toBe('33.3%');
});
it('顯著邊界不顛倒、不把很小的機率寫成零', () => {
  expect(probability(0.049975)).toBe('0.0499 < p < 0.05');
  expect(probability(0.050025)).toBe('0.05 < p < 0.0501');
  expect(probability(0.0000001)).toBe('p < 0.0001');
});

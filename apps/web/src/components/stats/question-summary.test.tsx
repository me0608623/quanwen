import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { ChoiceSummary, PriceSummary } from './question-summary';

afterEach(cleanup);

it('only labels ranking as first-place counts and explains the score direction', () => {
  const option = {optionId:'a',label:'紙品',count:1};
  const {rerender} = render(<ChoiceSummary answered={3} multiple data={[option]} />);
  expect(screen.queryByText(/第一名/)).toBeNull();
  rerender(<ChoiceSummary answered={3} multiple={false} data={[{...option,meanRank:2,points:6}]} />);
  expect(screen.getByText(/每降一名少一分/)).toBeTruthy();
  expect(screen.getByText('平均名次 2.00 · 加權積分 6')).toBeTruthy();
});

it('withholds missing price estimates and shows sample eligibility separately', () => {
  const {rerender} = render(<PriceSummary answered={5} data={{count:2}} />);
  expect(screen.getByText(/不足 3 份/)).toBeTruthy();
  expect(screen.queryByText('最適價格點')).toBeNull();
  rerender(<PriceSummary answered={5} data={{count:3,lower:0,upper:30,optimal:15,indifference:12}} />);
  expect(screen.getByText('0.00 至 30.00')).toBeTruthy();
  expect(screen.getByText(/排除同價 2 份/)).toBeTruthy();
  expect(screen.getByText(/僅供探索/)).toBeTruthy();
});

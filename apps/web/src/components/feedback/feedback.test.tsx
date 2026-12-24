import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { MutualPair } from '@/hooks/use-mutual';
import type { ShopItem } from '@/hooks/use-shop';
import type { Wallet } from '@/hooks/use-wallet';
import { QuestionnaireModel } from '@/lib/question-progress';
import { FillProgress } from './fill-progress';
import { CoinGoal, getCoinGoal } from './coin-goal';
import { MatchHighlight, isLiveMatch } from './match-notice';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  localStorage.clear();
});

it('updates conditional totals, keeps optional questions optional and does not infer submission', () => {
  const model = new QuestionnaireModel({ pages: [
    { name: 'one', elements: [
      { type: 'html', name: 'intro', html: 'Welcome' },
      { type: 'radiogroup', name: 'route', isRequired: true, choices: ['a', 'b'] },
    ] },
    { name: 'two', visibleIf: "{route} = 'a'", elements: [
      { type: 'text', name: 'why', isRequired: true },
    ] },
    { name: 'three', elements: [{ type: 'text', name: 'optional' }] },
  ] });
  render(<FillProgress model={model} busy={false} />);
  expect(screen.getByText('已答 0 / 2 題')).toBeTruthy();
  act(() => model.setValue('route', 'a'));
  expect(screen.getByText('已答 1 / 3 題')).toBeTruthy();
  act(() => model.setValue('why', '理由'));
  expect(screen.getByText('必答題已填，選答可略過')).toBeTruthy();
  act(() => model.setValue('route', 'b'));
  expect(screen.getByText('已答 1 / 2 題')).toBeTruthy();
  act(() => model.setValue('optional', '意見'));
  expect(screen.getByText('全數已填，尚未送出')).toBeTruthy();
  act(() => model.clearValue('optional'));
  expect(screen.getByRole('progressbar').getAttribute('aria-valuenow')).toBe('1');
});

it('gives identical progress feedback for opposite rating choices and does not reveal answer content', () => {
  const model = new QuestionnaireModel({ elements: [
    { name: 'rating', type: 'rating', isRequired: true },
    { name: 'reason', type: 'text', isRequired: true },
  ] });
  model.setValue('rating', 1);
  const { container, rerender } = render(<FillProgress model={model} busy={false} />);
  const low = container.innerHTML;
  expect(screen.getByText('完成一半，還有 1 題必答')).toBeTruthy();
  act(() => model.setValue('rating', 5));
  expect(container.innerHTML).toBe(low);
  act(() => model.setValue('reason', '私密回答'));
  expect(container.textContent).not.toContain('私密回答');
  rerender(<FillProgress model={model} busy />);
  expect(screen.getByText('正在送出…')).toBeTruthy();
});

function item(id: string, costCoins: number, extra?: Partial<ShopItem>): ShopItem {
  return { id, name: id + ' 券', costCoins, costPoints: 1, active: true, stockQty: -1,
    category: 'voucher_general', demo: false, imageUrl: null, faceValue: 0, description: null, sortOrder: 0, ...extra };
}
const items = [item('B', 200), item('C', 170, { stockQty: 0 }), item('A', 100),
  item('D', 0), item('E', 180, { active: false })];

it('uses only spendable coins and in-stock products, never moves a selected goal on reaching it', () => {
  expect(getCoinGoal(items, 160, '')).toMatchObject({ remaining: 40, affordable: 1, target: { id: 'B' } });
  expect(getCoinGoal(items, 100, 'A')).toMatchObject({ remaining: 0, pinned: true, target: { id: 'A' } });
  expect(getCoinGoal(items, 500, '')).toMatchObject({ remaining: 0, affordable: 2 });
  expect(getCoinGoal([item('a', 0)], 10, '')).toBeNull();
  expect(getCoinGoal(items, NaN, '')).toBeNull();
});

it('persists only the chosen item per wallet owner and explains unavailable goals', () => {
  const wallet: Wallet = { id: 'w', userId: 'a', cashBalance: 60, pointsBalance: 500, lockedCash: 200, updatedAt: '' };
  const { rerender } = render(<CoinGoal wallet={wallet} items={items} />);
  fireEvent.change(screen.getByRole('combobox'), { target: { value: 'B' } });
  expect(screen.getByText('還差 140 問幣')).toBeTruthy();
  expect(localStorage.getItem('qw:coin-goal:a')).toBe('B');
  rerender(<CoinGoal wallet={{ ...wallet, userId: 'b' }} items={items} />);
  expect(screen.getByText('還差 40 問幣')).toBeTruthy();
  rerender(<CoinGoal wallet={{ ...wallet, cashBalance: 200 }} items={items} />);
  expect(screen.getByText('目標達成！')).toBeTruthy();
  rerender(<CoinGoal wallet={wallet} items={[item('A', 100)]} />);
  expect(screen.getByText(/原目標暫時無法兌換/)).toBeTruthy();
});

it('shows one inline notice for an actionable match and withdraws it on cancellation', () => {
  const pair = { status: 'matched', id: 'pair-1', other: { surveyTitle: '滿意度' },
    nextAction: 'fill_other', expiresAt: null } as MutualPair;
  const { rerender } = render(<MatchHighlight pairs={[{ ...pair, status: 'waiting' }]} />);
  expect(screen.queryByRole('status')).toBeNull();
  rerender(<MatchHighlight pairs={[pair, { ...pair, id: 'pair-2' }]} />);
  expect(screen.getByRole('status').textContent).toContain('配對成功');
  expect(screen.getByRole('link').getAttribute('href')).toBe('/mutual/pair-1');
  for (const status of ['cancelled', 'expired', 'both_done'] as const) {
    rerender(<MatchHighlight pairs={[{ ...pair, status }]} />);
    expect(screen.queryByRole('status')).toBeNull();
  }
  rerender(<MatchHighlight pairs={[{ ...pair, nextAction: 'wait_other_fill' }]} />);
  expect(screen.queryByRole('status')).toBeNull();
  expect(isLiveMatch({ status: 'matched', expiresAt: new Date(1000).toISOString() }, 1000)).toBe(false);
});

it('removes a confirmed match at its deadline even without a new server response', () => {
  vi.useFakeTimers();
  const pair = { status: 'matched', id: 'pair-1', other: { surveyTitle: '滿意度' },
    nextAction: 'fill_other', expiresAt: new Date(Date.now() + 1000).toISOString() } as MutualPair;
  const { rerender } = render(<MatchHighlight pairs={[pair]} />);
  const original = screen.getByRole('status');
  rerender(<MatchHighlight pairs={[{ ...pair }]} />);
  expect(screen.getByRole('status')).toBe(original);
  act(() => vi.advanceTimersByTime(1000));
  expect(screen.queryByRole('status')).toBeNull();
});

it('estimates remaining time and finds the first visible required page without submitting', async () => {
  const { findRequired } = await import('@/lib/focus-question');
  const model = new QuestionnaireModel({ pages: [
    { elements: [{ type:'text', name:'optional' }] },
    { visibleIf: "{optional} = 'yes'", elements: [{type:'text',name:'hidden',isRequired:true}] },
    { elements: [{ type:'text', name:'last',isRequired:true }] },
  ] });
  const submit = vi.fn();
  model.onComplete.add(submit);
  render(<FillProgress model={model} busy={false} estimatedMinutes={6} onFindRequired={() => findRequired(model)} />);
  expect(screen.getByText('預估還需 6 分鐘')).toBeTruthy();
  act(() => model.setValue('optional', 'no'));
  expect(screen.getByText('預估還需 3 分鐘')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', {name:'前往未答必填題'}));
  expect(model.currentPage.questions[0].name).toBe('last');
  expect(model.data).toEqual({optional:'no'});
  act(() => model.setValue('last','done'));
  expect(screen.queryByRole('button')).toBeNull();
  expect(screen.queryByText(/預估還需/)).toBeNull();
  expect(submit).not.toHaveBeenCalled();
  model.dispose();
});

it('does not skip invalid optional answers when navigating to the next required question', async () => {
  const { findRequired } = await import('@/lib/focus-question');
  const model = new QuestionnaireModel({ pages: [
    {elements: [{ type:'text', name:'a', validators:[{type:'numeric',minValue:1}] }]},
    {elements: [{ type:'text', name:'b', isRequired:true }]},
  ] });
  model.setValue('a', '-1');
  findRequired(model);
  expect(model.currentPageNo).toBe(0);
  expect(model.getQuestionByName('a').errors.length).toBeGreaterThan(0);
  model.dispose();
});

it('keeps progress after a blocked submit, then clears it on completion and restores it on model change', () => {
  const make = () => new QuestionnaireModel({ elements:[{type:'text',name:'answer',isRequired:true}] });
  const model = make();
  const {rerender} = render(<FillProgress model={model} busy={false}/>);
  act(() => { model.completeLastPage(); });
  expect(screen.getByRole('progressbar')).toBeTruthy();
  act(() => { model.setValue('answer','test'); model.completeLastPage(); });
  expect(screen.queryByRole('progressbar')).toBeNull();
  expect(screen.queryByText(/尚未送出/)).toBeNull();
  const next = make();
  rerender(<FillProgress model={next} busy={false}/>);
  expect(screen.getByText('已答 0 / 1 題')).toBeTruthy();
  model.dispose();
  next.dispose();
});

it('lists only visible unanswered items with stable numbers when a branch changes', () => {
  const model = new QuestionnaireModel({ elements:[
    {type:'text', name:'a',isRequired:true},
    {type:'text', name:'b',isRequired:true,visibleIf:"{a} = 'yes'"},
    {type:'text', name:'c',isRequired:true},
  ]});
  render(<FillProgress model={model} busy={false} onFindRequired={()=>{}}/>);
  expect(screen.getByText('第 3 題')).toBeTruthy();
  expect(screen.queryByText('第 2 題')).toBeNull();
  act(()=>model.setValue('a','yes'));
  expect(screen.getByText('第 2 題')).toBeTruthy();
  expect(screen.queryByText('第 1 題')).toBeNull();
  act(()=>model.setValue('a','no'));
  expect(screen.queryByText('第 2 題')).toBeNull();
  model.dispose();
});

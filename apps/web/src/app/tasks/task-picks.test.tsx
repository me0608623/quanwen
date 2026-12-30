import { cleanup, render, renderHook, screen, fireEvent } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { AvailableSurvey } from '@/hooks/use-responses';
import type { UnfinishedSurvey } from '@/hooks/use-unfinished';
import { shortlist, TaskPicks, useTaskVisit, useWarmForm } from './task-picks';

vi.mock('@/components/unfinished-list', () => ({ timeLeft: () => '1 小時' }));
const post = vi.hoisted(() => vi.fn().mockResolvedValue({ status: 204 }));
vi.mock('@/lib/api', () => ({ api: { post } }));

const task = (id: string, changes: Partial<AvailableSurvey> = {}) => ({
  id, title: id, completedCount: 1, targetCount: 2, questionCount: 6, rewardPoints: 15, ...changes,
} as AvailableSurvey);
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); localStorage.clear(); });

it('keeps server order and removes drafts, external forms, coupons, expired and full tasks', () => {
  const now = Date.now();
  const tasks = [
    task('B'), task('A'), task('draft'), task('expired', { expiresAt: new Date(now).toISOString() }),
    task('full', { completedCount: 2 }), task('external', { externalUrl: 'https://example.org/' }),
    task('coupon', { isBrandSurvey: true, couponTitle: '餐券' }), task('unknown', { questionCount: 0 }),
    task('slow', { estimatedMinutes: 4 }),
  ];
  const drafts = [{ id: 'draft' } as UnfinishedSurvey];
  expect(shortlist(tasks, drafts, 3, now).map(t => t.id)).toEqual(['B', 'A']);
  expect(shortlist(tasks, drafts, 0, now).map(t => t.id)).toEqual(['B', 'A', 'unknown', 'slow']);
});

it('cycles, handles an empty budget and remembers the time only for this member', () => {
  const props = { tasks: [task('slow', { estimatedMinutes: 8 }), task('short', { estimatedMinutes: 5 })],
    drafts: [], now: Date.now() };
  const view = render(<TaskPicks {...props} member="a" key="a"/>);
  const budget = () => screen.getByRole('combobox', { name: '推薦填答時間' }) as HTMLSelectElement;
  fireEvent.click(screen.getByRole('button', { name: '換一份' }));
  expect(screen.getByRole('link').getAttribute('href')).toBe('/tasks/short');
  fireEvent.change(budget(), { target: { value: '3' } });
  expect(screen.getByRole('status').textContent).toContain('沒有符合時間');
  fireEvent.click(screen.getByRole('button', { name: '不限時間' }));
  expect(screen.getByRole('link').getAttribute('href')).toBe('/tasks/slow');
  fireEvent.change(budget(), { target: { value: '5' } });
  view.rerender(<TaskPicks {...props} member="b" key="b" />);
  expect(budget().value).toBe('0');
  view.rerender(<TaskPicks {...props} member="a" key="a" />);
  expect(budget().value).toBe('5');
  expect(screen.getByRole('link').getAttribute('href')).toBe('/tasks/short');
});

it('sends only a visible visit, with an empty body and no duplicate on refocus', () => {
  const state = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
  const hook = renderHook(() => useTaskVisit('member'));
  expect(post).not.toHaveBeenCalled();
  state.mockReturnValue('visible');
  document.dispatchEvent(new Event('visibilitychange'));
  document.dispatchEvent(new Event('visibilitychange'));
  expect(post).toHaveBeenCalledTimes(1);
  expect(post).toHaveBeenCalledWith('/tasks/visit', {}, expect.any(Object));
  hook.unmount();
});

it('keeps skips local to a member, with undo and expiry even after reload', () => {
  const now = Date.now();
  vi.spyOn(Date, 'now').mockReturnValue(now);
  const tasks = [task('A'), task('B')];
  const list = (member: string, time = now) =>
    <TaskPicks key={member} member={member} tasks={tasks} drafts={[]} now={time} />;
  localStorage.setItem('qw:task-skips:a', '{');
  const view = render(list('a'));
  const skip = () => fireEvent.click(screen.getByRole('button', { name: '略過一天' }));
  const current = () => screen.getByRole('link').getAttribute('href');
  skip();
  expect(current()).toBe('/tasks/B');
  view.rerender(list('b'));
  expect(current()).toBe('/tasks/A');
  view.rerender(list('a'));
  expect(current()).toBe('/tasks/B');
  skip();
  expect(screen.queryByRole('link')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '復原略過' }));
  expect(current()).toBe('/tasks/A');
  skip();
  view.rerender(list('a', now + 86400000));
  expect(current()).toBe('/tasks/A');
  expect(screen.queryByRole('button', { name: '復原略過' })).toBeNull();
});

it('skips loading the renderer on metered or slow links and cancels idle work on exit', () => {
  const request = vi.fn(() => 19);
  const cancel = vi.fn();
  vi.stubGlobal('requestIdleCallback', request);
  vi.stubGlobal('cancelIdleCallback', cancel);
  const network = { effectiveType: '4g', saveData: true };
  vi.stubGlobal('navigator', { connection: network });
  const { rerender, unmount } = renderHook((enabled: boolean) => useWarmForm(enabled), { initialProps: true });
  expect(request).not.toHaveBeenCalled();
  rerender(false);
  network.saveData = false;
  network.effectiveType = '3g';
  rerender(true);
  expect(request).not.toHaveBeenCalled();
  rerender(false);
  network.effectiveType = '4g';
  rerender(true);
  expect(request).toHaveBeenCalledOnce();
  unmount();
  expect(cancel).toHaveBeenCalledWith(19);
});

it('counts a card only after it stays half visible and attributes the clicked allocation', () => {
  vi.useFakeTimers();
  post.mockClear();
  let observe!: (rows: {intersectionRatio:number}[])=>void;
  vi.stubGlobal('IntersectionObserver', class {
    constructor(cb:typeof observe){observe=cb;}
    observe() {}
    disconnect() {}
  });
  try {
    const recommendation: AvailableSurvey['recommendation'] = {
      score:1,reasons:[],pick:{order:0,source:'new',ticket:'fixture'},
    };
    render(<TaskPicks member="a" now={Date.now()} tasks={[task('A'),task('B',{recommendation})]} drafts={[]}/>);
    expect(screen.getByText('近三天新上架')).toBeTruthy();
    observe([{intersectionRatio:1}]);
    vi.advanceTimersByTime(999);
    observe([{intersectionRatio:0}]);
    vi.advanceTimersByTime(1000);
    expect(post).toHaveBeenCalledTimes(1);
    observe([{intersectionRatio:.5}]);
    vi.advanceTimersByTime(1000);
    expect(post.mock.calls[1][1]).toEqual({id:'B',event:'seen',ticket:'fixture'});
    const link = screen.getByRole('link');
    link.addEventListener('click',e=>e.preventDefault());
    fireEvent.click(link);
    expect(post.mock.calls[2][1]).toEqual({id:'B',event:'clicked',ticket:'fixture'});
  } finally { vi.useRealTimers(); }
});

it('offers a longer time only for eligible visible picks and does not start a survey', () => {
  const tasks = [task('draft',{estimatedMinutes:4}),task('long',{estimatedMinutes:9})];
  render(<TaskPicks member="m" tasks={tasks} drafts={[{id:'draft'} as UnfinishedSurvey]} now={Date.now()} />);
  const limit = screen.getByRole('combobox', {name:'推薦填答時間'});
  fireEvent.change(limit,{target:{value:'3'}});
  expect(screen.queryByRole('link')).toBeNull();
  fireEvent.click(screen.getByRole('button',{name:'改看 10 分鐘內'}));
  expect(screen.getByRole('link').getAttribute('href')).toBe('/tasks/long');
});

it('uses only the page time filter even with a different saved card setting', () => {
  localStorage.setItem('qw:task-minutes:page', '3');
  render(<TaskPicks member="page" filteredByPage tasks={[task('wanted', { estimatedMinutes: 8 })]} drafts={[]} now={Date.now()}/>);
  expect(screen.queryByRole('combobox', { name: '推薦填答時間' })).toBeNull();
  expect(screen.getByRole('link').getAttribute('href')).toBe('/tasks/wanted');
});

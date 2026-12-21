import { cleanup, render, renderHook, screen, fireEvent } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { AvailableSurvey } from '@/hooks/use-responses';
import type { UnfinishedSurvey } from '@/hooks/use-unfinished';
import { shortlist, TaskPicks, useTaskVisit } from './task-picks';

vi.mock('@/components/unfinished-list', () => ({ timeLeft: () => '1 小時' }));
const post = vi.hoisted(() => vi.fn().mockResolvedValue({ status: 204 }));
vi.mock('@/lib/api', () => ({ api: { post } }));

const task = (id: string, changes: Partial<AvailableSurvey> = {}) => ({
  id, title: id, completedCount: 1, targetCount: 2, questionCount: 6, rewardPoints: 15, ...changes,
} as AvailableSurvey);
afterEach(() => { cleanup(); vi.restoreAllMocks(); localStorage.clear(); });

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

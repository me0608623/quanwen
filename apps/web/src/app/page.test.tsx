import { render, screen, fireEvent, within } from '@testing-library/react';
import { it, expect } from 'vitest';
import HomePage, { metadata } from './page';

it('offers both sides a distinct, actionable starting point, with the same prominence', () => {
  render(<HomePage />);
  const region = screen.getByRole('region', { name: '選擇開始方式' });
  const panels = within(region).getAllByRole('article');
  expect(panels).toHaveLength(2);
  for (const [i, heading, action, dest] of [
    [0, '我要發問卷', '建立問卷', '/dashboard/surveys/new'],
    [1, '我要填問卷', '探索問卷', '/tasks'],
  ] as const) {
    const role = within(panels[i]);
    expect(role.getByRole('heading', { name: heading, level: 2 })).toBeTruthy();
    expect(role.getByRole('link', { name: action }).getAttribute('href')).toBe(dest);
    expect(JSON.stringify(metadata.title)).toContain(heading.slice(2));
  }
  expect(panels[1].textContent).toContain('問幣');
});
it('retains comparison, reciprocal match, rewards, drafts, FAQ and legacy section targets', () => {
  render(<HomePage />);
  expect(screen.getAllByRole('row')).toHaveLength(4);
  for (const id of ['modes', 'how-it-works', 'mutual-flow', 'analytics', 'questions'])
    expect(document.getElementById(id)).toBeTruthy();
  const header = within(screen.getByRole('banner'));
  expect(header.getByRole('link', { name: '獎勵商店' }).getAttribute('href')).toBe('/shop');
  expect(header.getByRole('link', { name: '未完成問卷' }).getAttribute('href')).toBe('/unfinished');
  expect(screen.getByRole('link', { name: '開始互填' }).getAttribute('href')).toBe('/mutual');
  const q = screen.getByText('填寫問卷後，多久可以獲得獎勵？');
  fireEvent.click(q);
  expect(q.closest('details')?.open).toBe(true);
  expect(screen.getByText('填答紀錄').getAttribute('href')).toBe('/tasks?tab=history');
});
it('dismisses the mobile menu on navigation or Escape and restores focus on Escape', () => {
  render(<HomePage />);
  const trigger = screen.getByRole('button', { name: '開啟導覽選單' });
  fireEvent.click(trigger);
  expect(trigger.getAttribute('aria-expanded')).toBe('true');
  const link = screen.getByRole('link', { name: '如何媒合' });
  fireEvent.keyDown(link, { key: 'Escape' });
  expect(document.activeElement).toBe(trigger);
  expect(trigger.getAttribute('aria-expanded')).toBe('false');
  fireEvent.click(trigger);
  fireEvent.click(link);
  expect(trigger.getAttribute('aria-expanded')).toBe('false');
});

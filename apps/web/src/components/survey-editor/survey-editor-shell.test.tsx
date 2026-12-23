import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { SurveyEditorShell } from './survey-editor-shell';
import { QuestionBlockList } from './question-block-list';
import { QuestionFlow } from './question-flow';
import type { SurveyQuestion } from '@/hooks/use-surveys';

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

function setup(width: number) {
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: query === '(max-width: 767px)' && width < 768 }));
  const select = vi.fn();
  const save = vi.fn();
  const publish = vi.fn();
  const preview = vi.fn();
  const questions: SurveyQuestion[] = [
    { type: 'text', title: '早餐飲品', isRequired: true, sortOrder: 0 },
    { type: 'rating', title: '評分', isRequired: true, sortOrder: 1 },
  ];
  render(
    <SurveyEditorShell surveyTitle="早餐" statusLabel="草稿" canEdit dirty
      savePending={false} publishPending={false} onTitleChange={vi.fn()}
      onBack={vi.fn()} onSave={save} onPublish={publish} onPreviewToggle={preview}
      previewOpen={false} previewPane={<p>試填</p>}
      questionsSidebar={<QuestionBlockList questions={questions} canEdit onAdd={vi.fn()}
        onSelect={select} onUpdateQuestion={vi.fn()} onDelete={vi.fn()} onReorder={vi.fn()} />}
      flowSidebar={<QuestionFlow questions={questions} onSelect={select} />}>
      編輯區
    </SurveyEditorShell>,
  );
  const toggle = screen.getByRole('button', { name: '開啟題目與設定面板' });
  if (width < 768) fireEvent.click(toggle);
  const row = screen.getByText('早餐飲品', { selector: 'span' }).closest<HTMLElement>('[data-select-question]')!;
  return { row, toggle, select, save, publish, preview };
}

it.each(['Enter', ' '])('closes the mobile drawer when a row is selected with %s', key => {
  const { row, toggle, select } = setup(390);
  row.focus();
  fireEvent.keyDown(row, { key });
  expect(select).toHaveBeenCalledExactlyOnceWith(0);
  expect(document.activeElement).toBe(screen.getByRole('main'));
  expect(toggle.getAttribute('aria-expanded')).toBe('false');
});

it('closes the picker before the drawer and restores focus on Escape', () => {
  const { toggle } = setup(375);
  const picker = screen.getByRole('button', { name: '+ 新增題目' });
  fireEvent.click(picker);
  fireEvent.keyDown(screen.getByRole('button', { name: /複選矩陣/ }), { key: 'Escape' });
  expect(document.activeElement).toBe(picker);
  expect(toggle.getAttribute('aria-expanded')).toBe('true');
  fireEvent.keyDown(picker, { key: 'Escape' });
  expect(toggle.getAttribute('aria-expanded')).toBe('false');
  expect(document.activeElement).toBe(toggle);
});

it('keeps mobile selection and dismissal separate from nested row actions', () => {
  const { row, select, toggle } = setup(390);
  fireEvent.click(screen.getByRole('button', { name: '刪除第 1 題' }));
  expect(select).not.toHaveBeenCalled();
  expect(toggle.getAttribute('aria-expanded')).toBe('true');
  fireEvent.click(row);
  expect(select).toHaveBeenCalledExactlyOnceWith(0);
  expect(toggle.getAttribute('aria-expanded')).toBe('false');
});

it('dismisses the drawer on Escape at the toggle and labels the section fields', () => {
  const { toggle } = setup(390);
  toggle.focus();
  fireEvent.keyDown(toggle, { key: 'Escape' });
  expect(toggle.getAttribute('aria-expanded')).toBe('false');
  fireEvent.click(toggle);
  fireEvent.click(screen.getByRole('button', { name: '從第 2 題開始新區段' }));
  expect(toggle.getAttribute('aria-expanded')).toBe('true');
  for (const name of ['問卷標題', '區段名稱', '區段說明（選填）']) {
    expect(screen.getByRole('textbox', { name })).toBeTruthy();
  }
});

it('returns to editing after a mobile flow selection', () => {
  const { toggle, select } = setup(390);
  fireEvent.click(screen.getByRole('button', { name: '流程' }));
  fireEvent.click(screen.getByRole('button', { name: /Q2 評分/ }));
  expect(select).toHaveBeenCalledExactlyOnceWith(1);
  expect(toggle.getAttribute('aria-expanded')).toBe('false');
});

it('keeps desktop question navigation and toolbar actions working', () => {
  const { row, select, save, publish, preview } = setup(1440);
  row.focus();
  fireEvent.keyDown(row, { key: 'Enter' });
  expect(document.activeElement).toBe(row);
  expect(select).toHaveBeenCalledExactlyOnceWith(0);
  for (const name of ['預覽', '儲存草稿', '發布']) fireEvent.click(screen.getByRole('button', { name }));
  for (const handler of [preview, save, publish]) expect(handler).toHaveBeenCalledTimes(1);
});

it.each(['pause', 'close'])('distinguishes hiding a pending %s from cancelling before submit', action => {
  const run = vi.fn(() => new Promise<void>(() => {}));
  const shell = (pending: boolean) => (
    <SurveyEditorShell surveyTitle="早餐" statusLabel="已發布" surveyStatus="published"
      canEdit={false} dirty={false} savePending={false} publishPending={false}
      onTitleChange={vi.fn()} onBack={vi.fn()} onSave={vi.fn()} onPublish={vi.fn()}
      onPreviewToggle={vi.fn()} previewOpen={false} previewPane={null}
      questionsSidebar={null} flowSidebar={null} onPause={run} onClose={run}
      pausePending={pending && action === 'pause'} closePending={pending && action === 'close'}>
      編輯區
    </SurveyEditorShell>
  );
  const { rerender } = render(shell(false));
  const button = (name: string) => screen.getByRole<HTMLButtonElement>('button', { name });
  fireEvent.click(button(action === 'pause' ? '下架/暫停問卷' : '結案問卷'));
  fireEvent.click(button(action === 'pause' ? '確認下架' : '確認結案'));
  rerender(shell(true));
  expect(screen.queryByRole('button', { name: '取消' })).toBeNull();
  fireEvent.click(button('隱藏進度'));
  expect(button('結案問卷').disabled).toBe(true);
  expect(button('下架/暫停問卷').disabled).toBe(true);
  expect(run).toHaveBeenCalledTimes(1);
});

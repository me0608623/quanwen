import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

// Simple helper since @testing-library/jest-dom is not installed
function assertInDocument(element: HTMLElement | null, message?: string) {
  expect(element, message ?? 'Expected element to be in document').not.toBeNull();
}
function assertNotInDocument(element: HTMLElement | null, message?: string) {
  expect(element, message ?? 'Expected element NOT to be in document').toBeNull();
}
import { QuestionBlockList } from './question-block-list';
import { api } from '@/lib/api';
import { QuestionEditor } from './question-editor';
import { validateSurveyQuestions } from '@/lib/survey-completeness';
import type { SurveyQuestion } from '@/hooks/use-surveys';

const baseQuestion: SurveyQuestion = {
  type: 'single_choice',
  title: 'Base title',
  description: '',
  sortOrder: 0,
  isRequired: true,
  options: [
    { id: 'opt-a', label: 'A', sortOrder: 0 },
    { id: 'opt-b', label: 'B', sortOrder: 1 },
  ],
};

describe('QuestionEditor', () => {
  it('moves questions without dragging and disables the first and last boundaries', () => {
    const props = { question: baseQuestion, onChange: vi.fn(), onRemove: vi.fn(), onMove: vi.fn(), questionCount: 2 };
    const { rerender } = render(<QuestionEditor {...props} index={0} />);
    const move = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
    move('上移第 1 題');
    move('下移第 1 題');
    rerender(<QuestionEditor {...props} index={1} />);
    move('下移第 2 題');
    move('上移第 2 題');
    expect(props.onMove.mock.calls).toEqual([[0, 1], [1, 0]]);
  });

  it('groups 24 choices and keeps matrix content when switching modes', () => {
    const props = { index: 0, onChange: vi.fn(), onRemove: vi.fn() };
    const question: SurveyQuestion = {
      ...baseQuestion, type: 'matrix', options: undefined,
      config: { matrix: { rows: ['服務'], columns: ['好', '普通'] } },
    };
    const { rerender } = render(<QuestionEditor {...props} question={question} />);
    const select = screen.getByLabelText('第 1 題類型');
    expect(within(select).getAllByRole('group')).toHaveLength(4);
    expect(within(select).getAllByRole('option')).toHaveLength(24);
    fireEvent.change(select, { target: { value: 'matrix_multi' } });
    const multi = props.onChange.mock.calls[0][0];
    expect(multi.config.matrix).toEqual({ rows: ['服務'], columns: ['好', '普通'], multiple: true });
    rerender(<QuestionEditor {...props} question={multi} />);
    expect(screen.getByRole('combobox', { name: '第 1 題類型', description: /每列可選多項/ })).toBe(select);
    fireEvent.change(select, { target: { value: 'matrix' } });
    expect(props.onChange.mock.calls[1][0].config.matrix).toEqual(question.config?.matrix);
  });

  it('sidebar supports dismissing with Escape and adding a multiple choice matrix', () => {
    const onAdd = vi.fn();
    render(<QuestionBlockList questions={[]} canEdit onAdd={onAdd} onReorder={vi.fn()} onDelete={vi.fn()} />);
    const add = screen.getByRole('button', { name: '+ 新增題目' });
    fireEvent.click(add);
    fireEvent.keyDown(screen.getByRole('button', { name: /複選矩陣/ }), { key: 'Escape' });
    expect(document.activeElement).toBe(add);
    expect(onAdd).not.toHaveBeenCalled();
    fireEvent.click(add);
    fireEvent.click(screen.getByRole('button', { name: /複選矩陣/ }));
    expect(onAdd).toHaveBeenCalledWith('matrix', { matrix: { multiple: true } });
  });

  // ─── Basic editing ────────────────────────────────────────────────
  it('edits title and description in content tab', () => {
    const onChange = vi.fn();
    render(<QuestionEditor question={baseQuestion} index={0} onChange={onChange} onRemove={vi.fn()} />);

    fireEvent.change(screen.getByPlaceholderText('題目文字'), { target: { value: 'Updated title' } });
    fireEvent.change(screen.getByPlaceholderText('題目說明（選填）'), { target: { value: 'Updated desc' } });

    expect(onChange).toHaveBeenCalled();
    const lastCall = onChange.mock.calls[onChange.mock.calls.length - 1][0];
    expect(lastCall.title).toBe('Base title');
    expect(lastCall.description).toBe('Updated desc');
  });

  it('calls onRemove when delete button is clicked', () => {
    const onRemove = vi.fn();
    render(<QuestionEditor question={baseQuestion} index={0} onChange={vi.fn()} onRemove={onRemove} />);
    fireEvent.click(screen.getByText('刪除'));
    expect(onRemove).toHaveBeenCalledOnce();
  });

  it('toggles required checkbox', () => {
    const onChange = vi.fn();
    render(<QuestionEditor question={baseQuestion} index={0} onChange={onChange} onRemove={vi.fn()} />);
    fireEvent.click(screen.getByLabelText('必填'));
    const next = onChange.mock.calls[0][0];
    expect(next.isRequired).toBe(false);
  });

  // ─── Question type selector: all 7 Phase 1 types ─────────────────
  it('switches to yes/no display type with fixed options', () => {
    const onChange = vi.fn();
    render(<QuestionEditor question={baseQuestion} index={0} onChange={onChange} onRemove={vi.fn()} />);

    fireEvent.change(screen.getByLabelText('第 1 題類型'), { target: { value: 'yes_no' } });

    const next = onChange.mock.calls[0][0];
    expect(next.type).toBe('single_choice');
    expect(next.config.variant).toBe('yes_no');
    expect(next.options.map((o: { label: string }) => o.label)).toEqual(['是', '否']);
  });

  it('removes the single-choice attention check when switching to ranking', () => {
    const question = {
      ...baseQuestion, config: { isAttentionCheck: true, correctValue: 'A', kind: 'instruction', shuffleOption: true },
    };
    const onChange = vi.fn();
    render(<QuestionEditor question={question} index={0} onChange={onChange} onRemove={vi.fn()} />);
    const select = screen.getByLabelText('第 1 題類型');
    fireEvent.change(select, { target: { value: 'dropdown' } });
    expect(onChange.mock.calls[0][0].config).toMatchObject(question.config);
    fireEvent.change(select, { target: { value: 'ranking' } });
    const next = onChange.mock.calls[1][0];
    expect(next.options).toEqual(baseQuestion.options);
    expect(next.config).toEqual({ variant: 'ranking', shuffleOption: true });
  });

  it('switches to dropdown display type preserving existing options', () => {
    const onChange = vi.fn();
    render(<QuestionEditor question={baseQuestion} index={0} onChange={onChange} onRemove={vi.fn()} />);

    fireEvent.change(screen.getByLabelText('第 1 題類型'), { target: { value: 'dropdown' } });

    const next = onChange.mock.calls[0][0];
    expect(next.type).toBe('single_choice');
    expect(next.config.renderAs).toBe('dropdown');
    // Should preserve original options (opt-a, opt-b)
    expect(next.options).toHaveLength(2);
  });

  it('switches to multiple_choice type preserving existing options', () => {
    const onChange = vi.fn();
    render(<QuestionEditor question={baseQuestion} index={0} onChange={onChange} onRemove={vi.fn()} />);

    fireEvent.change(screen.getByLabelText('第 1 題類型'), { target: { value: 'multiple_choice' } });

    const next = onChange.mock.calls[0][0];
    expect(next.type).toBe('multiple_choice');
    expect(next.options).toHaveLength(2);
  });

  it('switches to text type and clears options', () => {
    const onChange = vi.fn();
    render(<QuestionEditor question={baseQuestion} index={0} onChange={onChange} onRemove={vi.fn()} />);

    fireEvent.change(screen.getByLabelText('第 1 題類型'), { target: { value: 'text' } });

    const next = onChange.mock.calls[0][0];
    expect(next.type).toBe('text');
    expect(next.options).toBeUndefined();
  });

  it('switches to rating type and clears options', () => {
    const onChange = vi.fn();
    render(<QuestionEditor question={baseQuestion} index={0} onChange={onChange} onRemove={vi.fn()} />);

    fireEvent.change(screen.getByLabelText('第 1 題類型'), { target: { value: 'rating' } });

    const next = onChange.mock.calls[0][0];
    expect(next.type).toBe('rating');
    expect(next.options).toBeUndefined();
  });

  it('switches to numeric type with inputType config flag', () => {
    const onChange = vi.fn();
    render(<QuestionEditor question={baseQuestion} index={0} onChange={onChange} onRemove={vi.fn()} />);

    fireEvent.change(screen.getByLabelText('第 1 題類型'), { target: { value: 'numeric' } });

    const next = onChange.mock.calls[0][0];
    expect(next.type).toBe('text');
    expect(next.config.inputType).toBe('numeric');
    expect(next.options).toBeUndefined();
  });

  // ─── Option editing for choice types ──────────────────────────────
  it('adds a new option', () => {
    const onChange = vi.fn();
    render(<QuestionEditor question={baseQuestion} index={0} onChange={onChange} onRemove={vi.fn()} />);

    fireEvent.click(screen.getByText('+ 新增選項'));

    const next = onChange.mock.calls[0][0];
    expect(next.options).toHaveLength(3);
    expect(next.options[2].label).toBe('');
  });

  it.each([
    ['上移選項 2', 'B'],
    ['刪除選項 1', 'B'],
    ['刪除選項 2', null],
  ])('匯入草稿後%s，跳題仍對應原本的選項', (action, expected) => {
    const onChange = vi.fn();
    const question = {
      ...baseQuestion,
      options: ['A', 'B', 'C'].map((label, sortOrder) => ({ label, sortOrder })),
      config: { skipLogic: [{ selectedOptionId: 'option-1', skipToEnd: true }] },
    };
    render(<QuestionEditor question={question} index={0} onChange={onChange} onRemove={vi.fn()} />);
    fireEvent.click(screen.getByLabelText(action));
    const next: SurveyQuestion = onChange.mock.calls[0][0];
    const rules = next.config?.skipLogic as { selectedOptionId: string }[];
    if (!expected) return expect(rules).toHaveLength(0);
    const selected = next.options?.find((o, i) => (o.id ?? 'option-' + i) === rules[0].selectedOptionId);
    expect(selected?.label).toBe(expected);
  });

  it('removes an option', () => {
    const onChange = vi.fn();
    render(<QuestionEditor question={baseQuestion} index={0} onChange={onChange} onRemove={vi.fn()} />);

    const removeButtons = screen.getAllByText('X');
    fireEvent.click(removeButtons[0]);

    const next = onChange.mock.calls[0][0];
    expect(next.options).toHaveLength(1);
    expect(next.options[0].label).toBe('B');
  });

  it('edits an option label', () => {
    const onChange = vi.fn();
    render(<QuestionEditor question={baseQuestion} index={0} onChange={onChange} onRemove={vi.fn()} />);

    fireEvent.change(screen.getByPlaceholderText('選項 1'), { target: { value: 'Updated A' } });

    const next = onChange.mock.calls[0][0];
    expect(next.options[0].label).toBe('Updated A');
  });

  // ─── AI quality check toggle ──────────────────────────────────────
  it('toggles per-question AI quality check flag', () => {
    const onChange = vi.fn();
    render(<QuestionEditor question={baseQuestion} index={0} onChange={onChange} onRemove={vi.fn()} />);

    fireEvent.click(screen.getByLabelText('啟用 AI 品質審核（此題）'));

    const next = onChange.mock.calls[0][0];
    expect(next.config.aiQualityCheckEnabled).toBe(false);
  });

  it('defaults AI quality check to enabled when config is undefined', () => {
    const question = { ...baseQuestion, config: undefined };
    render(<QuestionEditor question={question} index={0} onChange={vi.fn()} onRemove={vi.fn()} />);

    const checkbox = screen.getByLabelText('啟用 AI 品質審核（此題）') as HTMLInputElement;
    expect(checkbox.checked).toBe(true); // aiQualityCheckEnabled !== false → default true
  });

  // ─── Logic builder UI ─────────────────────────────────────────────
  it.each([
    { selectedOptionId: 'option-1' },
    { selectedOptionLabel: '否' },
    { selectedOptionId: 'no', selectedOptionLabel: '是' },
  ])('displays the imported yes/no condition for %o', rule => {
    const question = {
      ...baseQuestion, options: ['是', '否'].map((label, sortOrder) => ({ label, sortOrder })),
      config: { variant: 'yes_no', skipLogic: [{ ...rule, skipToEnd: true }] },
    };
    const onChange = vi.fn();
    render(<QuestionEditor question={question} index={0} onChange={onChange} onRemove={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: '邏輯' }));
    const select = screen.getByLabelText('跳題條件:選項') as HTMLSelectElement;
    expect(select.value).toBe('no');
    fireEvent.change(select, { target: { value: 'yes' } });
    expect(onChange.mock.calls[0][0].config.skipLogic[0].selectedOptionId).toBe('yes');
  });

  it.each([
    { rule: { selectedOptionLabel: 'B' }, expected: 'opt-b' },
    { rule: { selectedOptionId: 'opt-b', selectedOptionLabel: 'A' }, expected: 'opt-b' },
    { rule: { selectedOptionId: 'deleted', selectedOptionLabel: 'B' }, expected: '' },
    { rule: { selectedOptionLabel: 'B' }, duplicate: true, expected: '' },
  ])('displays the imported choice condition without guessing for %o', ({ rule, duplicate, expected }) => {
    const question = {
      ...baseQuestion,
      options: duplicate ? baseQuestion.options?.map(o => ({ ...o, label: 'B' })) : baseQuestion.options,
      config: { skipLogic: [{ ...rule, skipToEnd: true }] },
    };
    render(<QuestionEditor question={question} index={0} onChange={vi.fn()} onRemove={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: '邏輯' }));
    const select = screen.getByLabelText('跳題條件:選項') as HTMLSelectElement;
    expect(select.value).toBe(expected);
  });

  it.each(['single_choice', 'multiple_choice'] as const)('keeps a label-only branch when renaming a %s option', type => {
    const onChange = vi.fn();
    const question = {
      ...baseQuestion, type,
      config: { skipLogic: [{ selectedOptionLabel: 'B', skipToEnd: true }] },
    };
    render(<QuestionEditor question={question} index={0} onChange={onChange} onRemove={vi.fn()} />);
    fireEvent.change(screen.getByPlaceholderText('選項 2'), { target: { value: '新版 B' } });
    const next: SurveyQuestion = onChange.mock.calls[0][0];
    expect(next.config?.skipLogic).toEqual([{ selectedOptionId: 'opt-b', skipToEnd: true }]);
    expect(validateSurveyQuestions([next])).toEqual([]);
  });

  it('adds logic rule and syncs into config.skipLogic', () => {
    const onChange = vi.fn();
    render(
      <QuestionEditor
        question={baseQuestion}
        index={0}
        onChange={onChange}
        onRemove={vi.fn()}
        jumpTargets={[{ index: 1, title: 'Next' }]}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: '邏輯' }));
    fireEvent.click(screen.getByRole('button', { name: '+ 新增跳題規則' }));

    const firstCall = onChange.mock.calls[0][0];
    expect(firstCall.config.skipLogic).toHaveLength(1);
    expect(firstCall.config.skipLogic[0].selectedOptionId).toBe('opt-a');
  });

  it('shows no jump rules message when logic tab has none', () => {
    render(<QuestionEditor question={baseQuestion} index={0} onChange={vi.fn()} onRemove={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: '邏輯' }));
    assertInDocument(screen.getByText('尚未設定跳題規則。'));
  });

  it('removes a jump rule', () => {
    const onChange = vi.fn();
    const questionWithRule: SurveyQuestion = {
      ...baseQuestion,
      config: {
        skipLogic: [
          { selectedOptionId: 'opt-a', skipToQuestionIndex: 1 },
        ],
      },
    };
    render(
      <QuestionEditor
        question={questionWithRule}
        index={0}
        onChange={onChange}
        onRemove={vi.fn()}
        jumpTargets={[{ index: 1, title: 'Next Q' }]}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: '邏輯' }));
    fireEvent.click(screen.getByText('移除'));

    const next = onChange.mock.calls[0][0];
    expect(next.config.skipLogic).toBeUndefined();
  });

  it('sets a jump rule to end survey', () => {
    const onChange = vi.fn();
    const questionWithRule: SurveyQuestion = {
      ...baseQuestion,
      config: {
        skipLogic: [
          { selectedOptionId: 'opt-a', skipToQuestionIndex: 1 },
        ],
      },
    };
    render(
      <QuestionEditor
        question={questionWithRule}
        index={0}
        onChange={onChange}
        onRemove={vi.fn()}
        jumpTargets={[{ index: 1, title: 'Next Q' }]}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: '邏輯' }));

    // Find the "則跳至" select and change to "結束問卷"
    const selects = screen.getAllByRole('combobox');
    const jumpSelect = selects.find((s) => s.textContent?.includes('Next Q'));
    if (jumpSelect) {
      fireEvent.change(jumpSelect, { target: { value: '__end__' } });
      const next = onChange.mock.calls[0][0];
      expect(next.config.skipLogic[0].skipToEnd).toBe(true);
      expect(next.config.skipLogic[0].skipToQuestionIndex).toBeUndefined();
    }
  });

  // ─── Rating-specific controls ─────────────────────────────────────
  it('renders max rating input for rating type', () => {
    const ratingQuestion: SurveyQuestion = {
      type: 'rating',
      title: 'Rate us',
      sortOrder: 0,
      isRequired: true,
      config: { maxRating: 7 },
    };
    render(<QuestionEditor question={ratingQuestion} index={0} onChange={vi.fn()} onRemove={vi.fn()} />);

    // Should show "最大評分" label
    assertInDocument(screen.getByText('最大評分'));
  });

  // ─── Numeric-specific controls ────────────────────────────────────
  it('renders min/max inputs for numeric type', () => {
    const numericQuestion: SurveyQuestion = {
      type: 'text',
      title: 'Age',
      sortOrder: 0,
      isRequired: true,
      config: { inputType: 'numeric', minValue: 0, maxValue: 100 },
    };
    render(<QuestionEditor question={numericQuestion} index={0} onChange={vi.fn()} onRemove={vi.fn()} />);

    assertInDocument(screen.getByText('最小值'));
    assertInDocument(screen.getByText('最大值'));
  });

  // ─── Content/Logic tab switching ──────────────────────────────────
  it('starts on content tab by default', () => {
    render(<QuestionEditor question={baseQuestion} index={0} onChange={vi.fn()} onRemove={vi.fn()} />);
    assertInDocument(screen.getByPlaceholderText('題目文字'));
  });

  it('switches to logic tab and hides content inputs', () => {
    render(<QuestionEditor question={baseQuestion} index={0} onChange={vi.fn()} onRemove={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: '邏輯' }));
    assertNotInDocument(screen.queryByPlaceholderText('題目文字'));
    assertInDocument(screen.getByText('尚未設定跳題規則。'));
  });

  it('switches back to content tab from logic tab', () => {
    render(<QuestionEditor question={baseQuestion} index={0} onChange={vi.fn()} onRemove={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: '邏輯' }));
    fireEvent.click(screen.getByRole('button', { name: '內容' }));
    assertInDocument(screen.getByPlaceholderText('題目文字'));
  });
});

describe.each([
  ['single_choice', 'image_choice'],
  ['multiple_choice', 'image_multi'],
] as const)('%s / %s', (type, variant) => {
  it.each<[string, string[]]>([
    ['上移選項 2', ['修改後的 B', 'A', 'C']],
    ['刪除選項 1', ['修改後的 B', 'C']],
    ['刪除選項 2', ['A', 'C']],
    ['+ 新增選項', ['A', '修改後的 B', 'C', '']],
  ])(
    '匯入的圖片選項在上傳中%s，圖片和跳題仍跟著原選項',
    async (action, expected) => {
      let question: SurveyQuestion = {
        ...baseQuestion, type,
        options: ['A', 'B', 'C'].map((label, sortOrder) => ({ label, sortOrder })),
        config: {
          variant, imageUrls: ['/uploads/a.png', '/uploads/b.png', '/uploads/c.png'],
          skipLogic: [{ selectedOptionId: 'option-1', skipToEnd: true }],
        },
      };
      let finish!: () => void;
      const post = vi.spyOn(api, 'post').mockImplementationOnce(() => new Promise(resolve => {
        finish = () => resolve({ data: { data: { url: '/uploads/new.png' } } });
      }));
      const editor = () => <QuestionEditor question={question} index={0} onRemove={vi.fn()}
        onChange={change => {
          question = typeof change === 'function' ? change(question) : change;
          view.rerender(editor());
        }} />;
      const view = render(editor());
      try {
        const input = screen.getByText('選項 2 圖片').parentElement!.querySelector('input[type=file]')!;
        fireEvent.change(input, { target: { files: [new File(['test'], 'new.png', { type: 'image/png' })] } });
        const target = action.startsWith('+') ? screen.getByText(action) : screen.getByLabelText(action);
        fireEvent.click(target);
        const position = expected.indexOf('修改後的 B');
        if (position !== -1) {
          fireEvent.change(screen.getByPlaceholderText('選項 ' + (position + 1)), { target: { value: '修改後的 B' } });
        }
        await act(async () => finish());
        const urls = question.config!.imageUrls as string[];
        expect(JSON.parse(JSON.stringify(question.options))).toEqual(expected.map((label, sortOrder) => ({
          id: expect.any(String), label, sortOrder,
        })));
        expect(urls).toEqual(expected.map(label => label === '修改後的 B' ? '/uploads/new.png' :
          label ? '/uploads/' + label.toLowerCase() + '.png' : ''));
        const rules = question.config!.skipLogic as { selectedOptionId: string }[];
        expect(rules).toEqual(position === -1 ? [] : [{ selectedOptionId: question.options![position].id, skipToEnd: true }]);
        expect(post).toHaveBeenCalledOnce();
      } finally {
        post.mockRestore();
        view.unmount();
      }
    },
  );
});

it('moves picture URLs together with options and clears incompatible settings on switch', () => {
  const props = { index: 0, onChange: vi.fn(), onMove: vi.fn(), questionCount: 10, onRemove: vi.fn() };
  const question = { ...baseQuestion, config: { variant: 'image_choice', imageUrls: ['/uploads/a.jpg', '/uploads/b.png'] } };
  const { rerender } = render(<QuestionEditor {...props} question={question} />);
  fireEvent.change(screen.getByLabelText('移動第 1 題至'), { target: { value: '9' } });
  expect(props.onMove).toHaveBeenCalledWith(0, 9);
  fireEvent.click(screen.getByLabelText('上移選項 2'));
  const next = props.onChange.mock.calls[0][0];
  expect(next.options[0].label).toBe('B');
  expect(next.config.imageUrls).toEqual(['/uploads/b.png', '/uploads/a.jpg']);
  rerender(<QuestionEditor {...props} question={next} />);
  fireEvent.change(screen.getByLabelText('第 1 題類型'), { target: { value: 'slider' } });
  expect(props.onChange.mock.calls[1][0].config).toEqual({ variant: 'slider', scaleStart: 0, maxRating: 100, step: 1 });
});

it('disables duplicate but keeps the applied attention check and its answer visible at 50', () => {
  const duplicate = vi.fn();
  const props = { question: { ...baseQuestion, config: { isAttentionCheck: true, correctValue: 'B' } },
    index: 0, onChange: vi.fn(), onRemove: vi.fn(), onDuplicate: duplicate };
  const { rerender } = render(<QuestionEditor {...props} questionCount={50} />);
  expect(screen.getByText('反作弊檢核題')).toBeTruthy();
  expect(screen.getByText(/正解為「B」/)).toBeTruthy();
  const copy = screen.getByRole('button', { name: '複製此題' });
  fireEvent.click(copy);
  expect(duplicate).not.toHaveBeenCalled();
  rerender(<QuestionEditor {...props} questionCount={49} />);
  fireEvent.click(copy);
  expect(duplicate).toHaveBeenCalledOnce();
});

it('closes an open question picker when another edit fills the final slot', () => {
  const add = vi.fn();
  const panel = (length: number) => <QuestionBlockList canEdit onAdd={add}
    questions={Array.from({ length }, (_, sortOrder) => ({ ...baseQuestion, sortOrder }))}
    onReorder={vi.fn()} onSelect={vi.fn()} onDelete={vi.fn()} onDuplicate={vi.fn()} />;
  const { rerender } = render(panel(49));
  const picker = screen.getByRole('button', { name: '+ 新增題目' }) as HTMLButtonElement;
  fireEvent.click(picker);
  expect(picker.getAttribute('aria-expanded')).toBe('true');
  rerender(panel(50));
  expect(picker.disabled).toBe(true);
  expect(picker.getAttribute('aria-expanded')).toBe('false');
  expect(screen.queryByRole('button', { name: /複選矩陣/ })).toBeNull();
  expect(add).not.toHaveBeenCalled();
});

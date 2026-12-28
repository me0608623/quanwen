import { useState } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { SurveySearch } from './workspace';

afterEach(cleanup);

function Harness() {
  const [query, setQuery] = useState('');
  return <SurveySearch query={query} onChange={setQuery} />;
}

const input = () => screen.getByLabelText('搜尋問卷標題') as HTMLInputElement;

describe('SurveySearch', () => {
  it('clears and refocuses the input via the clear button', () => {
    render(<Harness />);
    fireEvent.change(input(), { target: { value: '社團' } });
    expect(input().value).toBe('社團');
    fireEvent.click(screen.getByRole('button', { name: '清除搜尋' }));
    expect(input().value).toBe('');
    expect(document.activeElement).toBe(input());
  });

  it('clears on Escape', () => {
    render(<Harness />);
    fireEvent.change(input(), { target: { value: 'abc' } });
    fireEvent.keyDown(input(), { key: 'Escape', code: 'Escape' });
    expect(input().value).toBe('');
  });

  it('does not clear on composing Escape', () => {
    render(<Harness />);
    fireEvent.change(input(), { target: { value: 'abc' } });
    fireEvent.keyDown(input(), { key: 'Escape', isComposing: true });
    fireEvent.keyDown(input(), { key: 'Escape', keyCode: 229 });
    expect(input().value).toBe('abc');
  });
});

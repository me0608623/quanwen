import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { QualityNext } from './quality-next';

describe('QualityNext', () => {
  it('hides when the issues list is missing', () => {
    const notEligible = render(<QualityNext eligible={false} />);
    expect(notEligible.container.textContent).toBe('');
    expect(notEligible.container.firstChild).toBeNull();
    const eligible = render(<QualityNext eligible />);
    expect(eligible.container.textContent).toBe('');
  });

  it('hides when the issues list is empty', () => {
    const { container } = render(<QualityNext issues={[]} eligible={false} />);
    expect(container.textContent).toBe('');
  });

  it('ignores whitespace-only messages', () => {
    const { container } = render(<QualityNext issues={['', '   ', '\t\n']} eligible={false} />);
    expect(container.textContent).toBe('');
  });

  it('trims and deduplicates messages', () => {
    const { container } = render(
      <QualityNext issues={['  身分驗證  ', '身分驗證', ' 收入證明 ']} eligible={false} />,
    );
    const items = Array.from(container.querySelectorAll('li'), (item) => item.textContent);
    expect(items).toEqual(['身分驗證', '收入證明']);
    expect(container.textContent).toContain('待完成的驗證（2）');
  });

  it('renders markup-like messages as plain text, not elements', () => {
    const { container } = render(<QualityNext issues={['<b>已完成</b>']} eligible={false} />);
    expect(container.querySelector('b')).toBeNull();
    expect(container.textContent).toContain('<b>已完成</b>');
  });

  it('shows the eligible line and never exposes stale issues', () => {
    const { container } = render(<QualityNext issues={['過期的待辦']} eligible />);
    expect(container.textContent).toContain('下一步可由管理員評估，系統不會自動提高比例。');
    expect(container.textContent).not.toContain('過期的待辦');
    expect(container.querySelector('details')).toBeNull();
    expect(container.querySelector('li')).toBeNull();
    const empty = render(<QualityNext issues={[]} eligible />);
    expect(empty.container.textContent).toContain('下一步可由管理員評估，系統不會自動提高比例。');
  });
});

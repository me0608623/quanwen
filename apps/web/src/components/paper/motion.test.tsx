import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { AnswerProgress, PaperSeal } from './motion';

afterEach(cleanup);

function getFill(container: HTMLElement): HTMLElement {
  const fill = container.querySelector<HTMLElement>('.qw-fill');
  if (!fill) {
    throw new Error('expected a .qw-fill element');
  }
  return fill;
}

function fillTransform(fill: HTMLElement): string {
  return fill.style.transform || fill.getAttribute('style') || '';
}

describe('AnswerProgress', () => {
  it.each<[number, string, string, string]>([
    [32.3, '32', '32%', 'scaleX(0.32)'],
    [-1, '0', '0%', 'scaleX(0)'],
    [123, '100', '100%', 'scaleX(1)'],
    [Number.NaN, '0', '0%', 'scaleX(0)'],
  ])('clamps and rounds percent=%s', (percent, valueNow, visibleText, transform) => {
    const { container } = render(<AnswerProgress percent={percent} />);
    const bar = screen.getByRole('progressbar', { name: '填答進度' });
    expect(bar.getAttribute('aria-valuenow')).toBe(valueNow);
    expect(container.textContent).toContain(visibleText);
    expect(fillTransform(getFill(container))).toContain(transform);
  });

  it('updates aria-valuenow, visible text and fill on rerender', () => {
    const { container, rerender } = render(<AnswerProgress percent={32.3} />);
    const initial = screen.getByRole('progressbar', { name: '填答進度' });
    expect(initial.getAttribute('aria-valuenow')).toBe('32');
    expect(container.textContent).toContain('32%');
    expect(fillTransform(getFill(container))).toContain('scaleX(0.32)');

    rerender(<AnswerProgress percent={123} />);
    const overflow = screen.getByRole('progressbar', { name: '填答進度' });
    expect(overflow.getAttribute('aria-valuenow')).toBe('100');
    expect(container.textContent).toContain('100%');
    expect(fillTransform(getFill(container))).toContain('scaleX(1)');

    rerender(<AnswerProgress percent={Number.NaN} />);
    const notANumber = screen.getByRole('progressbar', { name: '填答進度' });
    expect(notANumber.getAttribute('aria-valuenow')).toBe('0');
    expect(container.textContent).toContain('0%');
    expect(fillTransform(getFill(container))).toContain('scaleX(0)');
  });
});

describe('PaperSeal', () => {
  it('preserves its text and renders a decorative svg without buttons', () => {
    const { container } = render(<PaperSeal>送出成功</PaperSeal>);
    expect(container.textContent).toContain('送出成功');
    const svg = container.querySelector('svg');
    expect(svg).not.toBeNull();
    expect(svg?.getAttribute('aria-hidden')).toBe('true');
    expect(container.querySelector('button')).toBeNull();
    expect(screen.queryAllByRole('button')).toHaveLength(0);
  });
});

import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { GuestChoices } from './guest-choices';

afterEach(cleanup);

describe('GuestChoices', () => {
  it('renders surveyor then respondent sheets with artwork and accessible names', () => {
    const enter = vi.fn();

    const { container } = render(<GuestChoices enter={enter} busy={false} />);

    const choices = container.querySelector('.qw-choices') as HTMLElement;
    expect(choices.getAttribute('aria-busy')).toBe('false');

    const sheets = Array.from(container.querySelectorAll<HTMLElement>('.qw-sheet'));
    expect(sheets.map((sheet) => sheet.dataset.role)).toEqual(['surveyor', 'respondent']);

    const artworks = Array.from(container.querySelectorAll<HTMLElement>('.qw-art'));
    expect(artworks.length).toBeGreaterThan(0);
    for (const art of artworks) {
      expect(art.getAttribute('aria-hidden')).toBe('true');
    }

    expect(screen.getByRole('button', { name: '我想發問卷' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '我想填問卷' })).toBeTruthy();
  });

  it('reflects busy state and disables actions', () => {
    const enter = vi.fn();

    const { container, rerender } = render(<GuestChoices enter={enter} busy={false} />);
    rerender(<GuestChoices enter={enter} busy />);

    const choices = container.querySelector('.qw-choices') as HTMLElement;
    expect(choices.getAttribute('aria-busy')).toBe('true');

    const buttons = Array.from(container.querySelectorAll<HTMLButtonElement>('button'));
    expect(buttons.length).toBeGreaterThan(0);
    for (const button of buttons) {
      expect(button.disabled).toBe(true);
      expect(button.hasAttribute('disabled')).toBe(true);
    }
  });
});

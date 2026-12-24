import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FirstGuide } from './first-guide';

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('FirstGuide', () => {
  it('opens and dismisses, resets per member, and tolerates blocked storage', () => {
    const { container, rerender } = render(<FirstGuide member='a' />);
    fireEvent.click(screen.getByText('第一次填答'));
    expect(container.querySelector('details')?.open).toBe(true);
    fireEvent.click(screen.getByText('不再顯示'));
    expect(localStorage.getItem('qw:guide:a')).toBe('1');
    expect(container.querySelector('details')).toBeNull();
    rerender(<FirstGuide member='b' />);
    expect(screen.getByText('不再顯示').textContent).toBe('不再顯示');
    rerender(<FirstGuide member='a' />);
    expect(container.querySelector('details')).toBeNull();
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('blocked'); });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('blocked'); });
    rerender(<FirstGuide member='c' />);
    expect(screen.getByText('第一次填答').textContent).toBe('第一次填答');
    fireEvent.click(screen.getByText('不再顯示'));
    expect(container.querySelector('details')).toBeNull();
  });
});

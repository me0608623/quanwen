// @vitest-environment jsdom
import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { LoadingSpinner } from './loading-spinner';

describe('LoadingSpinner', () => {
  it('exposes an accessible status role with default label', () => {
    render(<LoadingSpinner />);
    const status = screen.getByRole('status');
    expect(status.getAttribute('aria-label')).toBe('載入中');
    expect(screen.getByText('載入中')).toBeTruthy();
  });

  it('honours a custom label', () => {
    render(<LoadingSpinner label="處理中" />);
    expect(screen.getByRole('status').getAttribute('aria-label')).toBe('處理中');
  });
});

describe('loading states', () => {
  it('shows a single branded status during routing and removes it as soon as content is ready', () => {
    const { rerender } = render(<LoadingSpinner variant="screen" />);
    const status = screen.getByRole('status', { name: '載入中' });
    expect(status.textContent).toContain('券問 QuanWen');
    expect(status.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
    expect(status.querySelector('button, a, [tabindex]')).toBeNull();
    rerender(<button>免費開始</button>);
    expect(screen.queryByRole('status')).toBeNull();
    expect(screen.getByRole('button', { name: '免費開始' })).toBeTruthy();
  });

  it.each(['section', 'compact'] as const)('uses one contextual label inside a %s', (variant) => {
    render(<LoadingSpinner variant={variant} label="正在載入問卷" />);
    expect(screen.getByRole('status').textContent).toBe('正在載入問卷');
    expect(screen.getByText('正在載入問卷').classList.contains('sr-only')).toBe(false);
  });
});

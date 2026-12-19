import type { ReactNode } from 'react';
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import VerifyEmailPage from './page';

const { params, mutate } = vi.hoisted(() => ({ params: new URLSearchParams(), mutate: vi.fn() }));
vi.mock('next/navigation', () => ({ useSearchParams: () => params }));
vi.mock('@/hooks/use-auth', () => ({ useVerifyEmail: () => ({ status: 'idle', mutate }) }));
vi.mock('../_components/auth-shell', () => ({ AuthShell: ({ children }: { children: ReactNode }) => children }));

describe('email verification', () => {
  it('exits the loading state without a verification token', () => {
    params.delete('token');
    mutate.mockClear();
    render(<VerifyEmailPage />);
    expect(screen.queryByRole('status')).toBeNull();
    expect(screen.getByRole('heading', { name: '缺少驗證參數' })).toBeTruthy();
    expect(screen.getByRole('link', { name: '返回登入' }).getAttribute('href')).toBe('/auth/login');
    expect(mutate).not.toHaveBeenCalled();
  });

  it('announces verification while waiting for the request', () => {
    params.set('token', 'test-link');
    render(<VerifyEmailPage />);
    expect(screen.getByRole('status', { name: '正在驗證電子郵件' })).toBeTruthy();
    expect(mutate).toHaveBeenCalledWith('test-link');
  });
});

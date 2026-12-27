'use client';

import { paperTone, paperVars } from '@/components/paper/system';
import { Mark } from '@/components/brand/mark';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ReactQueryDevtools } from '@tanstack/react-query-devtools';
import { useEffect, useState } from 'react';
import { rememberPosition } from '@/lib/nearby';
import { sessionOwner } from '@/lib/session-owner';
import { clearTabDrafts } from '@/lib/draft-storage';
import { SESSION_OWNER, TOKEN_KEY } from '@/lib/token';
import { isBrandPath } from '@/lib/brand-pages';
import { usePathname } from 'next/navigation';
import { ClosedConnection } from '@/components/closed-connection';
import { WelcomeModal } from '@/components/welcome-modal';

export function Providers({ children }: { children: React.ReactNode }) {
  return process.env.NEXT_PUBLIC_CLOSED_BETA === '1'
    ? <ClosedSite>{children}</ClosedSite>
    : <AppProviders>{children}</AppProviders>;
}

// The public spread is a standalone static document. It never needs a seat,
// account-change listeners, or requests to the sleeping application server.
function ClosedSite({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  if (isBrandPath(pathname)) return children;
  return <AppProviders>
    <nav className="qw-mast" aria-label="平台導覽">
      <a href="/" aria-label="券問 QuanWen 首頁"><Mark size={36} animate />券問<span>QuanWen</span></a>
      <span>模擬問幣無現金價值</span>
      <a href="/beta">使用者中心</a>
    </nav>
    {children}
  </AppProviders>;
}

function AppProviders({ children }: { children: React.ReactNode }) {
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            staleTime: 60 * 1000,
            retry: 1,
          },
        },
      }),
  );

  useEffect(() => {
    // A different tab may sign out or switch users. Token rotation for the
    // same user should not interrupt editing or clear their draft.
    const resetTab = () => {
      rememberPosition();
      clearTabDrafts();
      queryClient.clear();
      window.location.replace(localStorage.getItem(TOKEN_KEY) ? '/dashboard' : '/auth/login');
    };
    // 返回快取頁面時，瀏覽器可能沒有派送背景期間的 storage 事件。
    let suspendedOwner: string | null | undefined;
    const suspend = () => { suspendedOwner = sessionOwner(); };
    const restore = (event: PageTransitionEvent) => {
      if (event.persisted && suspendedOwner !== undefined && suspendedOwner !== sessionOwner()) resetTab();
    };
    const syncAccount = (event: StorageEvent) => {
      if (event.storageArea !== window.localStorage) return;
      const switched = event.key === SESSION_OWNER && event.oldValue !== event.newValue;
      if (!switched && event.key !== null && !(event.key === TOKEN_KEY && !event.newValue)) return;
      // The initiating tab already cleared shared storage. A background tab
      // may receive this event after the next session has saved new answers.
      resetTab();
    };
    window.addEventListener('storage', syncAccount);
    window.addEventListener('pagehide', suspend);
    window.addEventListener('pageshow', restore);
    return () => {
      window.removeEventListener('storage', syncAccount);
      window.removeEventListener('pagehide', suspend);
      window.removeEventListener('pageshow', restore);
    };
  }, [queryClient]);

  return (
    <QueryClientProvider client={queryClient}>
      {process.env.NEXT_PUBLIC_CLOSED_BETA === '1' && <ClosedConnection />}
      {children}
      {process.env.NEXT_PUBLIC_CLOSED_BETA !== '1' && <WelcomeModal />}
      {process.env.NODE_ENV === 'development' && (
        <ReactQueryDevtools initialIsOpen={false} />
      )}
    </QueryClientProvider>
  );
}

// Keep a stable boundary so a tone change never resets a form.
export function PaperSurface({ children }: { children: React.ReactNode }) {
  const path = usePathname() ?? '/';
  const workspace = !isBrandPath(path) && !/^\/(auth|login)(\/|$)/.test(path);
  return <div
    id="main-content"
    tabIndex={-1}
    className={workspace ? 'outline-none qw-surface' : 'outline-none'}
    data-tone={workspace ? paperTone(path) : undefined}
    style={workspace ? paperVars(path) as React.CSSProperties : undefined}
  >{children}</div>;
}

'use client';

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ReactQueryDevtools } from '@tanstack/react-query-devtools';
import { useEffect, useState } from 'react';
import { clearEditorDrafts } from '@/lib/draft-storage';
import { SESSION_OWNER, TOKEN_KEY } from '@/lib/token';
import { WelcomeModal } from '@/components/welcome-modal';

export function Providers({ children }: { children: React.ReactNode }) {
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
    const syncAccount = (event: StorageEvent) => {
      if (event.storageArea !== window.localStorage) return;
      const switched = event.key === SESSION_OWNER && event.oldValue !== event.newValue;
      if (!switched && event.key !== null && !(event.key === TOKEN_KEY && !event.newValue)) return;
      clearEditorDrafts();
      queryClient.clear();
      window.location.replace(localStorage.getItem(TOKEN_KEY) ? '/dashboard' : '/auth/login');
    };
    window.addEventListener('storage', syncAccount);
    return () => window.removeEventListener('storage', syncAccount);
  }, [queryClient]);

  return (
    <QueryClientProvider client={queryClient}>
      {children}
      <WelcomeModal />
      {process.env.NODE_ENV === 'development' && (
        <ReactQueryDevtools initialIsOpen={false} />
      )}
    </QueryClientProvider>
  );
}

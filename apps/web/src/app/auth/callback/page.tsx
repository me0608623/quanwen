'use client';

import { useEffect, useRef } from 'react';
import { useRouter } from 'next/navigation';
import { useQueryClient } from '@tanstack/react-query';
import { completeOAuth } from '@/lib/oauth';
import { setToken } from '@/lib/token';
import { LoadingSpinner } from '@/components/ui/loading-spinner';

export default function AuthCallbackPage() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const pending = useRef<ReturnType<typeof completeOAuth> | null>(null);

  useEffect(() => {
    let cancelled = false;
    // Share the single-use exchange across React Strict Mode effect replays.
    if (!pending.current) {
      pending.current = completeOAuth(window.location.hash);
      window.history.replaceState(window.history.state, '', '/auth/callback');
    }
    pending.current.then(({ login, path }) => {
      if (cancelled) return;
      if (login) {
        setToken(login.token, login.user.id);
        queryClient.clear();
        queryClient.setQueryData(['auth', 'me'], login.user);
      } else {
        void queryClient.invalidateQueries({ queryKey: ['auth', 'linked-providers'] });
      }
      router.replace(path);
    }).catch(() => {
      if (!cancelled) router.replace('/auth/login?error=oauth_failed');
    });
    return () => { cancelled = true; };
  }, [router, queryClient]);

  return <LoadingSpinner variant="screen" label="正在完成登入" />;
}

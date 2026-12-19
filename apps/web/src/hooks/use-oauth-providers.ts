'use client';

import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { visibleProviders, type Provider } from '@/lib/oauth';

export function useOAuthProviders() {
  return useQuery({
    queryKey: ['oauth', 'providers'],
    queryFn: async ({ signal }) => {
      const { data } = await api.get<{ providers: Provider[] }>('/auth/oauth/providers', { signal, timeout: 15000 });
      if (!Array.isArray(data.providers)) throw new Error('登入方式載入失敗');
      return visibleProviders.filter(p => data.providers.includes(p));
    },
    enabled: visibleProviders.length > 0,
    staleTime: 30000,
    retry: false,
  });
}

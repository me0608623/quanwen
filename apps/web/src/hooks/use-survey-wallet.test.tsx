import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { expect, it, vi } from 'vitest';
import { useCloseSurvey, usePublishSurvey } from './use-surveys';

vi.mock('@/lib/api', () => ({ api: { post: async () => ({ data: {} }) } }));

it.each(['publish', 'close'])('invalidates wallet and transaction caches on %s', async action => {
  const client = new QueryClient();
  const keys = [['wallet'], ['wallet', 'transactions', 20]] as const;
  for (const key of keys) client.setQueryData(key, {});
  const { result } = renderHook(() => ({ publish: usePublishSurvey(), close: useCloseSurvey() }), {
    wrapper: ({ children }: { children: ReactNode }) =>
      <QueryClientProvider client={client}>{children}</QueryClientProvider>,
  });
  await act(async () => {
    await (action === 'publish' ? result.current.publish : result.current.close).mutateAsync('example');
  });
  for (const key of keys) expect(client.getQueryState(key)?.isInvalidated).toBe(true);
});

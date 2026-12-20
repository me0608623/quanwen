import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { api } from '@/lib/api';
import { usePublicLinkSurvey, useSubmitPublicResponse } from './use-responses';

vi.mock('@/lib/api', () => ({ api: { get: vi.fn(), post: vi.fn() } }));

afterEach(() => vi.resetAllMocks());

function guestForm() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const open = (guest: string) => renderHook((identity: string) => ({
    survey: usePublicLinkSurvey('example', identity),
    submit: useSubmitPublicResponse('example', identity),
  }), {
    initialProps: guest,
    wrapper: ({ children }: { children: ReactNode }) =>
      <QueryClientProvider client={client}>{children}</QueryClientProvider>,
  });
  return { client, open };
}

it.each([200, 409])('checks completion before showing a reopened guest form after HTTP %i', async status => {
  const { client, open } = guestForm();
  vi.mocked(api.get)
    .mockResolvedValueOnce({ data: { alreadySubmitted: false, startToken: 'initial' } })
    .mockResolvedValueOnce({ data: { alreadySubmitted: true } });
  if (status === 409) vi.mocked(api.post).mockRejectedValueOnce({ response: { status } });
  else vi.mocked(api.post).mockResolvedValueOnce({ data: { flagged: false } });

  const first = open('guest-one');
  await waitFor(() => expect(first.result.current.survey.data?.alreadySubmitted).toBe(false));
  await act(async () => {
    const request = first.result.current.submit.mutateAsync({ answers: [], startToken: 'initial' });
    if (status === 409) await expect(request).rejects.toMatchObject({ response: { status } });
    else await request;
  });
  first.unmount();
  const reopened = open('guest-one');
  expect(reopened.result.current.survey.data?.alreadySubmitted).not.toBe(false);
  await waitFor(() => expect(reopened.result.current.survey.data?.alreadySubmitted).toBe(true));
  reopened.unmount();
  client.clear();
});

it('keeps the timer on rerender but never shares it across guest identities', async () => {
  const { client, open } = guestForm();
  vi.mocked(api.get)
    .mockResolvedValueOnce({ data: { alreadySubmitted: false, startToken: 'first' } })
    .mockResolvedValueOnce({ data: { alreadySubmitted: false, startToken: 'second' } });
  const form = open('guest-one');
  await waitFor(() => expect(form.result.current.survey.data?.startToken).toBe('first'));
  form.rerender('guest-one');
  expect(api.get).toHaveBeenCalledTimes(1);
  form.rerender('guest-two');
  expect(form.result.current.survey.data?.startToken).not.toBe('first');
  await waitFor(() => expect(form.result.current.survey.data?.startToken).toBe('second'));
  const keys = client.getQueryCache().getAll().map(query => query.queryKey);
  expect(JSON.stringify(keys)).not.toContain('guest-');
  form.unmount();
  client.clear();
});

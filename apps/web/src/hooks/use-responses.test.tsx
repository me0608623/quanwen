import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { extractSubmitError, SurveyChangedError } from '@/lib/extract-error';
import { api } from '@/lib/api';
import { useDraftReminders } from './use-draft-reminders';
import { useLotteryResults, usePublicLinkSurvey, useSubmitPublicResponse, useSubmitResponse } from './use-responses';

vi.mock('@/lib/api', () => ({ api: { get: vi.fn(), post: vi.fn() } }));

afterEach(() => vi.resetAllMocks());

function guestForm() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const open = (guest: string) => renderHook((identity: string) => ({
    survey: usePublicLinkSurvey('example', identity),
    submit: useSubmitPublicResponse('example', identity, 'current'),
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
  else vi.mocked(api.post).mockResolvedValueOnce({ data: { flagged: false, responseId: 'receipt' } });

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

it.each(['current', 'previous', undefined])('only removes a matching draft on late completion for %s', async recoveryId => {
  const { client, open } = guestForm();
  let complete!: () => void;
  vi.mocked(api.get).mockReturnValueOnce(new Promise(resolve => {
    complete = () => resolve({ data: { alreadySubmitted: true, recoveryId } });
  }));
  const first = open('guest-one');
  const key = 'qw_fill_v1:example';
  const snapshot = JSON.stringify({ scope: 'current', answers: { q1: '新答案' } });
  try {
    await waitFor(() => expect(api.get).toHaveBeenCalledTimes(1));
    sessionStorage.setItem(key, snapshot);
    await act(async () => { complete(); });
    await waitFor(() => expect(first.result.current.survey.data?.alreadySubmitted).toBe(true));
    expect(sessionStorage.getItem(key)).toBe(recoveryId === 'current' ? null : snapshot);
  } finally {
    first.unmount();
    client.clear();
    sessionStorage.removeItem(key);
  }
});

it('checks a lost guest receipt with the same identity and only sends edits after a negative answer', async () => {
  const { client, open } = guestForm();
  const initial = { alreadySubmitted: false, recoveryId: 'current', startToken: 'initial' };
  vi.mocked(api.get).mockResolvedValueOnce({ data: initial })
    .mockRejectedValueOnce({ response: { status: 409 } })
    .mockResolvedValueOnce({ data: { ...initial, recoveryId: 'different' } })
    .mockResolvedValueOnce({ data: { ...initial, startToken: 'new' } })
    .mockResolvedValueOnce({ data: { alreadySubmitted: true } });
  vi.mocked(api.post).mockRejectedValueOnce({ response: { status: 503 } })
    .mockRejectedValueOnce(new Error('response lost'));
  const form = open('guest-one');
  await waitFor(() => expect(form.result.current.survey.data?.startToken).toBe('initial'));
  const send = (textAnswer: string) => form.result.current.submit.mutateAsync({
    answers: [{ questionId: 'q', textAnswer }], startToken: 'initial',
  });
  await act(async () => {
    await expect(send('原始')).rejects.toMatchObject({ response: { status: 503 } });
    await expect(send('查詢失敗')).rejects.toThrow('Could not confirm receipt');
    await expect(send('版本不符')).rejects.toBeInstanceOf(SurveyChangedError);
    expect(api.post).toHaveBeenCalledTimes(1);
    await expect(send('修改')).rejects.toThrow('response lost');
    await expect(send('已收到')).resolves.toMatchObject({ alreadySubmitted: true });
  });
  const credentials = expect.objectContaining({ headers: { 'x-anon-token': 'guest-one' } });
  expect(api.get).toHaveBeenCalledTimes(5);
  expect(api.get).toHaveBeenLastCalledWith('/public/tasks/example', credentials);
  expect(api.post).toHaveBeenCalledTimes(2);
  expect(api.post).toHaveBeenLastCalledWith('/public/tasks/example/submit', {
    answers: [{ questionId: 'q', textAnswer: '修改' }], startToken: 'initial',
  }, credentials);
  form.unmount();
  client.clear();
});

it('cancels an outstanding receipt check when leaving the form', async () => {
  const { client, open } = guestForm();
  const data = { alreadySubmitted: false, recoveryId: 'current' };
  let release!: () => void;
  vi.mocked(api.get).mockResolvedValueOnce({ data }).mockReturnValueOnce(new Promise(resolve => {
    release = () => resolve({ data });
  }));
  vi.mocked(api.post).mockRejectedValueOnce({ response: { status: 408 } });
  const form = open('guest-one');
  await waitFor(() => expect(form.result.current.survey.data?.alreadySubmitted).toBe(false));
  const send = () => form.result.current.submit.mutateAsync({ answers: [] });
  await act(async () => {
    await expect(send()).rejects.toMatchObject({ response: { status: 408 } });
  });
  const retry = send();
  await waitFor(() => expect(api.get).toHaveBeenCalledTimes(2));
  form.unmount();
  expect(vi.mocked(api.get).mock.calls[1][1]?.signal?.aborted).toBe(true);
  release();
  await expect(retry).rejects.toBeInstanceOf(SurveyChangedError);
  expect(api.post).toHaveBeenCalledTimes(1);
  client.clear();
});

it.each(['{', null, {}, { flagged: false }])('verifies incomplete success payload %j before retrying', async data => {
  const { client, open } = guestForm();
  vi.mocked(api.get).mockResolvedValueOnce({ data: { alreadySubmitted: false, recoveryId: 'current' } })
    .mockResolvedValueOnce({ data: { alreadySubmitted: true } });
  vi.mocked(api.post).mockResolvedValueOnce({ data });
  const form = open('guest-one');
  await waitFor(() => expect(form.result.current.survey.data?.alreadySubmitted).toBe(false));
  const submit = () => form.result.current.submit.mutateAsync({ answers: [] });
  await act(async () => {
    await expect(submit()).rejects.toThrow('Could not confirm receipt');
    await expect(submit()).resolves.toMatchObject({ alreadySubmitted: true });
  });
  expect(api.post).toHaveBeenCalledOnce();
  form.unmount();
  client.clear();
});

it('does not queue another submission behind the current tab or expose a guest credential', async () => {
  const { client, open } = guestForm();
  const request = vi.fn(async (_key, _options, callback) => callback(null));
  vi.stubGlobal('navigator', { locks: { request } });
  vi.mocked(api.get).mockResolvedValue({ data: { alreadySubmitted: false, recoveryId: 'current' } });
  const form = open('guest-one');
  try {
    await waitFor(() => expect(form.result.current.survey.data?.alreadySubmitted).toBe(false));
    await act(async () => {
      const submit = () => form.result.current.submit.mutateAsync({ answers: [] });
      const message = await submit().catch(extractSubmitError);
      expect(message).toContain('其他分頁正在送出');
      expect(api.post).not.toHaveBeenCalled();
      expect(request).toHaveBeenCalledWith('qw-fill-submit:current', { ifAvailable: true }, expect.any(Function));
      request.mockImplementationOnce(async (_key, _options, callback) => callback({}));
      vi.mocked(api.post).mockResolvedValueOnce({ data: { responseId: 'one', flagged: false } });
      await expect(submit()).resolves.toMatchObject({ responseId: 'one' });
      expect(api.post).toHaveBeenCalledOnce();
    });
  } finally {
    form.unmount();
    client.clear();
    vi.unstubAllGlobals();
  }
});

it.each([200, 409, 500])('only removes a recommended task on confirmed receipt (HTTP %i)', async status => {
  const client = new QueryClient();
  const keys = [['tasks', 'available', 'all'], ['tasks', 'available', 'sport']];
  const list = [{ id: 'example' }, { id: 'other' }];
  keys.forEach(key => client.setQueryData(key, list));
  client.setQueryData(['tasks', 'example'], { alreadySubmitted: false });
  const form = renderHook(() => useSubmitResponse('example'), {
    wrapper: ({ children }: { children: ReactNode }) =>
      <QueryClientProvider client={client}>{children}</QueryClientProvider>,
  });
  if (status === 200) vi.mocked(api.post).mockResolvedValueOnce({ data: { responseId: 'r', flagged: false } });
  else vi.mocked(api.post).mockRejectedValueOnce({ response: { status } });
  await act(async () => {
    const send = form.result.current.mutateAsync({ answers: [] });
    if (status === 200) await expect(send).resolves.toMatchObject({ responseId: 'r' });
    else await expect(send).rejects.toMatchObject({ response: { status } });
  });
  for (const key of keys) expect(client.getQueryData(key)).toEqual(status === 500 ? list : list.slice(1));
  form.unmount();
  client.clear();
});

it('automatically recovers a lost cloud acknowledgement through a read-only receipt probe', async () => {
  const {client,open} = guestForm();
  vi.mocked(api.get).mockResolvedValueOnce({data:{alreadySubmitted:false,recoveryId:'current'}})
    .mockResolvedValueOnce({data:{submitted:true}});
  vi.mocked(api.post).mockRejectedValueOnce(new Error('lost after commit'));
  const form = open('guest-one');
  await waitFor(() => expect(form.result.current.survey.data?.alreadySubmitted).toBe(false));
  await act(async () => {
    await expect(form.result.current.submit.mutateAsync({answers:[],draft:{scope:'current',revision:null}}))
      .resolves.toMatchObject({alreadySubmitted:true});
  });
  expect(api.get).toHaveBeenLastCalledWith('/public/tasks/example/receipt',expect.objectContaining({
    headers:{'x-anon-token':'guest-one'},
  }));
  expect(api.post).toHaveBeenCalledOnce();
  form.unmount();
  client.clear();
});


it('does not fetch lottery results or draft reminders on storage events in closed beta', () => {
  vi.stubEnv('NEXT_PUBLIC_CLOSED_BETA', '1');
  const client = new QueryClient();
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  let unmountHook: (() => void) | undefined;
  try {
    const { result, unmount } = renderHook(
      () => ({ lottery: useLotteryResults(), reminders: useDraftReminders(false, 'member-x') }),
      { wrapper }
    );
    unmountHook = unmount;
    act(() => {
      window.dispatchEvent(new StorageEvent('storage'));
    });
    expect(api.get).not.toHaveBeenCalled();
    expect(api.post).not.toHaveBeenCalled();
    expect(result.current.lottery).toBeDefined();
    expect(result.current.reminders).toBeDefined();
  } finally {
    unmountHook?.();
    vi.unstubAllEnvs();
    client.clear();
  }
});

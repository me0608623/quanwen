// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { checkClosedHealth } from './closed-health';

const OK_BODY = JSON.stringify({ status: 'ok' });
const ERROR_BODY = JSON.stringify({ status: 'error' });

type FakeResponseOptions = {
  status?: number;
  headers?: Record<string, string>;
  body?: string;
};

function fakeResponse({ status = 200, headers, body = OK_BODY }: FakeResponseOptions = {}) {
  return new Response(body, { status, headers });
}

const fetchMock = vi.fn();

beforeEach(() => {
  vi.useFakeTimers();
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('checkClosedHealth', () => {
  const NON_200_CASES: Array<[number, string]> = [
    [201, 'https://status-201.test.invalid'],
    [206, 'https://status-206.test.invalid'],
  ];

  const REJECTED_CONTENT_TYPES: Array<[string, string]> = [
    ['text/application/json', 'https://content-text-json.test.invalid'],
    ['application/jsonp', 'https://content-jsonp.test.invalid'],
  ];

  it.each(NON_200_CASES)('rejects non-200 %i responses', async (status, base) => {
    fetchMock.mockResolvedValue(
      fakeResponse({ status, headers: { 'content-type': 'application/json' } })
    );
    const result = await checkClosedHealth(base);
    expect(result.ready).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0]?.[0])).toContain(base);
  });

  it.each(REJECTED_CONTENT_TYPES)('rejects %s despite an ok status body', async (contentType, base) => {
    fetchMock.mockResolvedValue(fakeResponse({ headers: { 'content-type': contentType } }));
    const result = await checkClosedHealth(base);
    expect(result.ready).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('accepts a 200 response with Application/JSON; charset=utf-8', async () => {
    fetchMock.mockResolvedValue(
      fakeResponse({ headers: { 'content-type': 'Application/JSON; charset=utf-8' } })
    );
    const result = await checkClosedHealth('https://content-json-charset.test.invalid');
    expect(result.ready).toBe(true);
    expect(result.throttled).toBeFalsy();
  });

  it('schedules a generic 503 retry from the Retry-After header', async () => {
    fetchMock.mockResolvedValue(
      fakeResponse({ status: 503, headers: { 'Retry-After': '420' }, body: ERROR_BODY })
    );
    const startedAt = Date.now();
    const result = await checkClosedHealth('https://retry-after-420.test.invalid');
    expect(result.ready).toBe(false);
    expect(result.retryAt).toBe(startedAt + 420000);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('falls back to a short retry when Retry-After is malformed', async () => {
    fetchMock.mockResolvedValue(
      fakeResponse({ status: 503, headers: { 'Retry-After': '1.5' }, body: ERROR_BODY })
    );
    const startedAt = Date.now();
    const result = await checkClosedHealth('https://retry-after-malformed.test.invalid');
    expect(result.ready).toBe(false);
    expect(result.retryAt).toBe(startedAt + 4000);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('bounds an unrepresentable 429 delay at 12 minutes and reuses the cache until then', async () => {
    const base = 'https://hibernate-429.test.invalid';
    fetchMock.mockResolvedValue(
      fakeResponse({
        status: 429,
        headers: {
          'x-render-routing': 'hibernate-rate-limited',
          'Retry-After': '9'.repeat(40),
        },
        body: ERROR_BODY,
      })
    );

    const startedAt = Date.now();
    const first = await checkClosedHealth(base);
    expect(first.ready).toBe(false);
    expect(first.throttled).toBe(true);
    expect(first.retryAt).toBe(startedAt + 720000);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(1000);
    const cached = await checkClosedHealth(base);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(cached).toEqual(first);

    vi.advanceTimersByTime(720000 - 1000);
    fetchMock.mockResolvedValue(
      fakeResponse({ headers: { 'content-type': 'application/json' } })
    );
    const refreshed = await checkClosedHealth(base);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(refreshed.ready).toBe(true);
    expect(refreshed.throttled).toBeFalsy();
  });
});

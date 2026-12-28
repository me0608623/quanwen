// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  checkClosedHealth,
  noteClosedThrottle,
  currentClosedThrottle,
  forgetClosedHealth,
} from './closed-health'

const ORIGIN = 'https://sample.invalid'
const fetchMock = vi.fn()
const bases: string[] = []

function base(path: string): string {
  const url = `${ORIGIN}/${path}`
  bases.push(url)
  return url
}

beforeEach(() => {
  vi.useFakeTimers()
  fetchMock.mockReset()
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(() => {
  for (const url of bases) {
    forgetClosedHealth(url)
  }
  bases.length = 0
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('noteClosedThrottle / currentClosedThrottle', () => {
  it('reports only active hints', () => {
    const url = base('hint-active')
    expect(currentClosedThrottle(url)).toBeUndefined()

    const retryAt = Date.now() + 60_000
    noteClosedThrottle(url, retryAt)

    expect(currentClosedThrottle(url)).toMatchObject({
      ready: false,
      throttled: true,
      retryAt,
    })
  })

  it('ignores invalid hints', () => {
    const url = base('hint-invalid')
    noteClosedThrottle(url, Number.NaN)
    expect(currentClosedThrottle(url)).toBeUndefined()

    const retryAt = Date.now() + 60_000
    noteClosedThrottle(url, retryAt)
    noteClosedThrottle(url, Number.NaN)
    expect(currentClosedThrottle(url)).toMatchObject({ throttled: true, retryAt })
  })

  it('ignores expired hints', () => {
    const url = base('hint-expired')
    noteClosedThrottle(url, Date.now() - 1)
    expect(currentClosedThrottle(url)).toBeUndefined()

    const retryAt = Date.now() + 60_000
    noteClosedThrottle(url, retryAt)
    noteClosedThrottle(url, Date.now() - 1)
    expect(currentClosedThrottle(url)).toMatchObject({ throttled: true, retryAt })
  })

  it('drops a hint once it expires', () => {
    const url = base('hint-lifetime')
    const retryAt = Date.now() + 30_000
    noteClosedThrottle(url, retryAt)
    expect(currentClosedThrottle(url)).toBeDefined()

    vi.advanceTimersByTime(30_001)
    expect(currentClosedThrottle(url)).toBeUndefined()
  })

  it('keeps the longer retry window', () => {
    const url = base('hint-longest')
    const longer = Date.now() + 130_000
    const shorter = Date.now() + 60_000

    noteClosedThrottle(url, longer)
    noteClosedThrottle(url, shorter)

    expect(currentClosedThrottle(url)).toMatchObject({ throttled: true, retryAt: longer })

    vi.advanceTimersByTime(100_000)
    expect(currentClosedThrottle(url)).toMatchObject({ throttled: true, retryAt: longer })
  })

  it('extends the window when a later hint is longer', () => {
    const url = base('hint-extend')
    const shorter = Date.now() + 60_000
    const longer = Date.now() + 130_000

    noteClosedThrottle(url, shorter)
    noteClosedThrottle(url, longer)

    expect(currentClosedThrottle(url)).toMatchObject({ throttled: true, retryAt: longer })
  })

  it('keeps hints across forgetClosedHealth', () => {
    const url = base('hint-forget')
    const retryAt = Date.now() + 60_000
    noteClosedThrottle(url, retryAt)

    forgetClosedHealth(url)

    expect(currentClosedThrottle(url)).toMatchObject({
      ready: false,
      throttled: true,
      retryAt,
    })
  })
})

describe('checkClosedHealth', () => {
  it('caches a ready result', async () => {
    const url = base('health-ready')
    fetchMock.mockResolvedValueOnce(Response.json({ status: 'ok' }))

    const first = await checkClosedHealth(url)
    const second = await checkClosedHealth(url)

    expect(first).toMatchObject({ ready: true })
    expect(second).toMatchObject({ ready: true })
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('caches an unavailable result', async () => {
    const url = base('health-unavailable')
    fetchMock.mockResolvedValueOnce(
      Response.json({ status: 'unavailable' }, { status: 503 }),
    )

    const first = await checkClosedHealth(url)
    const second = await checkClosedHealth(url)

    expect(first).toMatchObject({ ready: false })
    expect(second).toMatchObject({ ready: false })
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('does not probe a throttled base before expiry', async () => {
    const url = base('health-throttled')
    noteClosedThrottle(url, Date.now() + 60_000)

    const first = await checkClosedHealth(url)
    vi.advanceTimersByTime(59_999)
    const second = await checkClosedHealth(url)

    expect(first).toMatchObject({ ready: false, throttled: true })
    expect(second).toMatchObject({ ready: false, throttled: true })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('serves an independent base while another one is throttled', async () => {
    const throttledUrl = base('health-throttled-peer')
    const readyUrl = base('health-ready-peer')
    noteClosedThrottle(throttledUrl, Date.now() + 60_000)
    fetchMock.mockResolvedValueOnce(Response.json({ status: 'ok' }))

    const [throttled, ready] = await Promise.all([
      checkClosedHealth(throttledUrl),
      checkClosedHealth(readyUrl),
    ])

    expect(throttled).toMatchObject({ ready: false, throttled: true })
    expect(ready).toMatchObject({ ready: true })
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('refreshes exactly at expiry', async () => {
    const url = base('health-expiry')
    const retryAt = Date.now() + 60_000
    noteClosedThrottle(url, retryAt)

    const throttled = await checkClosedHealth(url)
    expect(throttled).toMatchObject({ ready: false, throttled: true })
    expect(fetchMock).not.toHaveBeenCalled()

    vi.advanceTimersByTime(60_000)
    expect(currentClosedThrottle(url)).toBeUndefined()

    fetchMock.mockResolvedValueOnce(Response.json({ status: 'ok' }))
    const refreshed = await checkClosedHealth(url)

    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(refreshed).toMatchObject({ ready: true })
  })

  it('resolves a pending shared probe as throttled for all callers', async () => {
    const url = base('health-late-note')
    let resolveProbe: (response: Response) => void = () => {}
    fetchMock.mockReturnValueOnce(
      new Promise<Response>((resolve) => {
        resolveProbe = resolve
      }),
    )

    const retryAt = Date.now() + 60_000
    const callers = [checkClosedHealth(url), checkClosedHealth(url)]
    noteClosedThrottle(url, retryAt)
    await Promise.resolve()

    expect(fetchMock).toHaveBeenCalledTimes(1)
    resolveProbe(Response.json({ status: 'ok' }))

    const results = await Promise.all(callers)
    expect(results[0]).toMatchObject({ ready: false, throttled: true })
    expect(results[1]).toMatchObject({ ready: false, throttled: true })

    const cached = await checkClosedHealth(url)
    expect(cached).toMatchObject({ ready: false, throttled: true })
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })
})

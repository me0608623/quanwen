import { afterEach, describe, expect, it, vi } from 'vitest';
import { SubmissionWindow } from './submission-window';

const tick = () => vi.advanceTimersByTimeAsync(4);
afterEach(() => { vi.useRealTimers(); });

describe('SubmissionWindow', () => {
  it('flushes a full group before timers advance', async () => {
    vi.useFakeTimers();
    const batch = vi.fn(async (_s: string, v: number[]) => v);
    const w = new SubmissionWindow<number, number>(batch, 2);
    const a = w.schedule('s', 1);
    await expect(w.schedule('s', 2)).resolves.toBe(2);
    await expect(a).resolves.toBe(1);
    expect(batch).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });
  it('waits 4ms for a partial group', async () => {
    vi.useFakeTimers();
    const w = new SubmissionWindow<number, number>(async (_s, v) => v, 2);
    const p = w.schedule('s', 1);
    await expect(Promise.race([p, Promise.resolve('pending')])).resolves.toBe('pending');
    await tick();
    await expect(p).resolves.toBe(1);
  });
  it('starts a fresh group after a full flush', async () => {
    vi.useFakeTimers();
    const calls: number[][] = [];
    const w = new SubmissionWindow<number, number>(async (_s, v) => (calls.push(v), v), 2);
    await Promise.all([w.schedule('s', 1), w.schedule('s', 2)]);
    const p = w.schedule('s', 3);
    await tick();
    await expect(p).resolves.toBe(3);
    expect(calls).toEqual([[1, 2], [3]]);
  });
  it('rejects every promise on sync throw or incomplete batch', async () => {
    vi.useFakeTimers();
    const t = new SubmissionWindow<number, number>(() => {
      throw new Error('boom');
    }, 2);
    const settled = await Promise.allSettled([t.schedule('s', 1), t.schedule('s', 2)]);
    expect(settled.map((s) => s.status)).toEqual(['rejected', 'rejected']);
    const i = new SubmissionWindow<number, number>(async () => [], 1);
    await expect(i.schedule('s', 1)).rejects.toThrow('Incomplete submission batch');
  });
  it('keeps surveys independent', async () => {
    vi.useFakeTimers();
    const batch = vi.fn(async (s: string, v: number[]) => v.map((x) => x + (s === 'a' ? 10 : 20)));
    const w = new SubmissionWindow<number, number>(batch, 2);
    const a = w.schedule('a', 1);
    const b = w.schedule('b', 1);
    await tick();
    await expect(a).resolves.toBe(11);
    await expect(b).resolves.toBe(21);
    expect(batch).toHaveBeenCalledTimes(2);
  });
});

it('splits heavy payloads before dispatch without stranding a partial group', async () => {
  vi.useFakeTimers();
  const groups: number[][] = [];
  const w = new SubmissionWindow<number, number>(async (_, v) => (groups.push(v), v), 4);
  const pending = [3, 2, 2, 8, 1].map((cost, i) => w.schedule('x', i, cost));
  await tick();
  expect(await Promise.all(pending)).toEqual([0,1,2,3,4]);
  expect(groups).toEqual([[0],[1,2],[3],[4]]);
});

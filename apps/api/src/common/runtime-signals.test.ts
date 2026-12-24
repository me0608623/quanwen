import { describe, expect, it } from 'vitest';
import { RuntimeSignals } from './runtime-signals';

const T = 1_000_000_000_000;

describe('RuntimeSignals', () => {
  it('evicts oldest http samples beyond 2048 without shifting', () => {
    const s = new RuntimeSignals();
    for (let i = 0; i < 2050; i++) s.response(1, 200, T + i);
    expect(s.snapshot(T + 2049).requests).toBe(2048);
    // oldest retained is i=2; newest is i=2049
    s.response(1000, 200, T + 2049);
    expect(s.snapshot(T + 2049).slowRequests).toBe(1);
  });

  it('evicts oldest ai attempts beyond 512', () => {
    const s = new RuntimeSignals();
    for (let i = 0; i < 513; i++) s.attempt('glm-4.7-flash', i === 0 ? 'limited' : 'ok', false, T + i);
    const snap = s.snapshot(T + 512);
    expect(snap.attempts).toBe(512);
    expect(snap.limited).toBe(0); // first (limited) evicted
  });

  it('evicts oldest db samples beyond 1024', () => {
    const s = new RuntimeSignals();
    for (let i = 0; i < 1025; i++) s.query(1, T + i);
    expect(s.snapshot(T + 1024).dbSamples).toBe(1024);
  });

  it('ignores future and expired samples', () => {
    const s = new RuntimeSignals();
    s.response(1, 200, T + 1); // future
    s.response(1, 200, T - 16 * 60_000); // expired
    s.response(1, 200, T - 15 * 60_000 + 1); // inside
    s.attempt('x', 'ok', false, T + 5); // future
    s.query(1, T + 5); // future
    const snap = s.snapshot(T);
    expect(snap.requests).toBe(1);
    expect(snap.attempts).toBe(0);
    expect(snap.dbSamples).toBe(0);
  });

  it('computes p99 and dbP95 via nearest rank', () => {
    const s = new RuntimeSignals();
    for (let i = 1; i <= 100; i++) s.response(i, 200, T);
    for (let i = 1; i <= 20; i++) s.query(i, T);
    const snap = s.snapshot(T);
    expect(snap.p99).toBe(99);
    expect(snap.p95).toBe(95);
    expect(snap.dbP95).toBe(19); // ceil(20*0.95)=19
  });

  it('returns null percentiles when empty', () => {
    const s = new RuntimeSignals();
    const snap = s.snapshot(T);
    expect(snap.p99).toBeNull();
    expect(snap.dbP95).toBeNull();
  });

  it('slow thresholds: requests >500, queries >=500', () => {
    const s = new RuntimeSignals();
    s.response(500, 200, T);
    s.response(501, 200, T);
    s.query(500, T);
    s.query(499, T);
    const snap = s.snapshot(T);
    expect(snap.slowRequests).toBe(1);
    expect(snap.slowQueries).toBe(1);
  });

  it('rejects non-finite db samples and clamps negatives', () => {
    const s = new RuntimeSignals();
    s.query(NaN, T);
    s.query(Infinity, T);
    s.query(-5, T);
    const snap = s.snapshot(T);
    expect(snap.dbSamples).toBe(1);
    expect(snap.dbP95).toBe(0);
  });

  it('lists recent events newest first', () => {
    const s = new RuntimeSignals();
    s.attempt('glm-4.7-flash', 'ok', false, T);
    s.attempt('glm-4.5-flash', 'limited', true, T + 1);
    s.attempt('cf-qwen3.8-27b', 'timeout', false, T + 2);
    s.attempt('unknown-model', 'failed', false, T + 3);
    const snap = s.snapshot(T + 10);
    expect(snap.events.map(e => e.model)).toEqual(['other', 'cf-qwen3.8-27b', 'glm-4.5-flash']);
    expect(snap.backups).toBe(1);
    expect(snap.rescued).toBe(0);
  });
});

import { runtime, timedRead } from './runtime-signals';
it('counts successful and failed reads without retaining their contents', async () => {
  const before = runtime.snapshot().dbSamples;
  expect(await timedRead(Promise.resolve('private-row'))).toBe('private-row');
  await expect(timedRead(Promise.reject(new Error('private-row')))).rejects.toThrow('private-row');
  expect(runtime.snapshot().dbSamples).toBe(before + 2);
  expect(JSON.stringify(runtime.snapshot())).not.toContain('private-row');
});

it('isolates successful service timings from all HTTP timings', () => {
  const s = new RuntimeSignals();
  for (let i = 1; i <= 20; i++) s.submission(i + .2, T);
  s.submission(NaN, T);
  s.submission(99, T - 900000);
  expect(s.snapshot(T)).toMatchObject({requests:0, savedCount:20, submitP95:20});
});

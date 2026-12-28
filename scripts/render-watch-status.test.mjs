import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyStatus } from './render-watch-status.mjs';

const TRANSIENT = [408, 425, 502, 503, 504, 520, 521, 522, 523, 524];
const DATE = 'Wed, 21 Oct 2015 07:28:00 GMT';
const LONG_SECONDS = '999999999999999999999999';

for (const expected of [200, 401]) {
  test(`exact ${expected} is inspect regardless of hint`, () => {
    assert.equal(classifyStatus(expected, expected), 'inspect');
    assert.equal(classifyStatus(expected, expected, '100'), 'inspect');
  });

  test(`transient statuses need a nonblank string hint (expected ${expected})`, () => {
    for (const status of TRANSIENT) {
      assert.equal(classifyStatus(status, expected), 'unknown');
      assert.equal(classifyStatus(status, expected, ''), 'unknown');
      assert.equal(classifyStatus(status, expected, '  \t'), 'unknown');
      assert.equal(classifyStatus(status, expected, 100), 'unknown');
      assert.deepEqual(classifyStatus(status, expected, ' 100 '), { limited: true, hint: '100' });
      assert.deepEqual(classifyStatus(status, expected, DATE), { limited: true, hint: DATE });
      assert.deepEqual(classifyStatus(status, expected, LONG_SECONDS), {
        limited: true,
        hint: LONG_SECONDS,
      });
    }
  });

  test(`429 is always limited (expected ${expected})`, () => {
    assert.deepEqual(classifyStatus(429, expected), { limited: true, hint: null });
    assert.deepEqual(classifyStatus(429, expected, ''), { limited: true, hint: null });
    assert.deepEqual(classifyStatus(429, expected, 100), { limited: true, hint: null });
    assert.deepEqual(classifyStatus(429, expected, ' 100 '), { limited: true, hint: '100' });
    assert.deepEqual(classifyStatus(429, expected, DATE), { limited: true, hint: DATE });
  });

  test(`other statuses are bad even with hints (expected ${expected})`, () => {
    const wrong = expected === 200 ? 401 : 200;
    for (const status of [wrong, 403, 500]) {
      assert.equal(classifyStatus(status, expected), 'bad');
      assert.equal(classifyStatus(status, expected, '100'), 'bad');
    }
  });
}

test('invalid status or expected is unknown', () => {
  for (const expected of [undefined, null, 204, '200']) {
    assert.equal(classifyStatus(200, expected), 'unknown');
  }
  for (const status of [undefined, null, '200', 200.5, NaN, Infinity, -1, 0, 99, 600]) {
    assert.equal(classifyStatus(status, 200), 'unknown');
    assert.equal(classifyStatus(status, 401, '100'), 'unknown');
  }
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { auditSummary } from './audit-policy.mjs';

const SEVERITIES = ['critical', 'high', 'moderate', 'low', 'info'];

const counts = (overrides = {}) => ({
  critical: 0,
  high: 0,
  moderate: 0,
  low: 0,
  info: 0,
  ...overrides
});

const report = ({ vulnerabilities = counts(), advisories = {}, totalDependencies = 3 } = {}) => ({
  metadata: { totalDependencies, vulnerabilities },
  advisories
});

const advisory = (severity) => ({ severity });

const reportWith = (severity) => report({
  vulnerabilities: counts({ [severity]: 1 }),
  advisories: { '1': advisory(severity) }
});

const expected = (overrides, blocked) => ({ blocked, ...counts(overrides) });

const assertThrows = (value) => assert.throws(() => auditSummary(value));

test('clean report is allowed', () => {
  assert.deepStrictEqual(auditSummary(report()), expected({}, false));
});

for (const severity of ['critical', 'high']) {
  test(`${severity} blocks`, () => {
    assert.deepStrictEqual(auditSummary(reportWith(severity)), expected({ [severity]: 1 }, true));
  });
}

for (const severity of ['moderate', 'low', 'info']) {
  test(`${severity} is allowed`, () => {
    assert.deepStrictEqual(auditSummary(reportWith(severity)), expected({ [severity]: 1 }, false));
  });
}

test('critical and high together block', () => {
  const input = report({
    vulnerabilities: counts({ critical: 1, high: 1 }),
    advisories: { '1': advisory('critical'), '2': advisory('high') }
  });
  assert.deepStrictEqual(auditSummary(input), expected({ critical: 1, high: 1 }, true));
});

test('moderate and low together are allowed', () => {
  const input = report({
    vulnerabilities: counts({ moderate: 1, low: 1 }),
    advisories: { '1': advisory('moderate'), '2': advisory('low') }
  });
  assert.deepStrictEqual(auditSummary(input), expected({ moderate: 1, low: 1 }, false));
});

test('rejects null, error field, and arrays', () => {
  assertThrows(null);
  assertThrows([]);
  assertThrows([report()]);
  assertThrows({ ...report(), error: { code: 'AUDIT_FAILED' } });
  assertThrows({ ...report(), metadata: null });
  assertThrows({ ...report(), metadata: [] });
  assertThrows({ ...report(), metadata: { totalDependencies: 3, vulnerabilities: null }, advisories: {} });
  assertThrows({ ...report(), metadata: { totalDependencies: 3, vulnerabilities: [] }, advisories: {} });
  assertThrows({ ...report(), advisories: null });
  assertThrows({ ...report(), advisories: [] });
});

test('rejects missing and negative vulnerability counts', () => {
  for (const severity of SEVERITIES) {
    const missing = counts();
    delete missing[severity];
    assertThrows(report({ vulnerabilities: missing }));
    assertThrows(report({ vulnerabilities: counts({ [severity]: -1 }) }));
  }
});

test('rejects zero totalDependencies', () => {
  assertThrows(report({ totalDependencies: 0 }));
});

test('rejects unknown severity', () => {
  assertThrows(report({
    vulnerabilities: counts({ high: 1 }),
    advisories: { '1': advisory('unknown') }
  }));
});

test('rejects inconsistent counts', () => {
  assertThrows(report({ vulnerabilities: counts({ high: 1 }), advisories: {} }));
  assertThrows(report({ vulnerabilities: counts({ high: 0 }), advisories: { '1': advisory('high') } }));
  assertThrows(report({
    vulnerabilities: counts({ high: 2 }),
    advisories: { '1': advisory('high') }
  }));
  assertThrows(report({
    vulnerabilities: counts({ high: 1 }),
    advisories: { '1': advisory('critical') }
  }));
});

test('counts affected versions, not paths or unique advisory IDs', () => {
  const input = report({
    vulnerabilities: counts({ high: 2 }),
    advisories: { id: { severity: 'high', findings: [
      { version: '1.0.0', paths: ['a', 'b'] }, { version: '2.0.0', paths: ['c'] },
    ] } }
  });
  assert.deepStrictEqual(auditSummary(input), expected({ high: 2 }, true));
  for (const findings of [[], null, {}]) {
    assertThrows(report({ advisories: { id: { severity: 'high', findings } } }));
  }
});

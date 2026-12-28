import test from 'node:test';
import assert from 'node:assert/strict';
import { auditSummary } from './audit-policy.mjs';

const ZERO_COUNTS = { critical: 0, high: 0, moderate: 0, low: 0, info: 0 };
const CLEAN_SUMMARY = { blocked: false, critical: 0, high: 0, moderate: 0, low: 0, info: 0 };

function makeReport(advisories, counts = {}) {
  return {
    metadata: { totalDependencies: 10, vulnerabilities: { ...ZERO_COUNTS, ...counts } },
    advisories,
  };
}

const finding = (version, paths = []) => ({ version, paths });

function thrownBy(input) {
  try {
    auditSummary(input);
  } catch (error) {
    return error;
  }
  return undefined;
}

test('clean report resolves to the exact zeroed summary and is not blocked', () => {
  assert.deepEqual(auditSummary(makeReport({})), CLEAN_SUMMARY);
});

test('high counts vulnerable versions, never paths', () => {
  const advisories = {
    'pkg-a': {
      severity: 'high',
      findings: [finding('1.0.0', ['pkg-a', 'pkg-b']), finding('2.0.0', ['pkg-c'])],
    },
  };
  assert.deepEqual(auditSummary(makeReport(advisories, { high: 2 })), {
    blocked: true,
    critical: 0,
    high: 2,
    moderate: 0,
    low: 0,
    info: 0,
  });
});

test('advisory with omitted findings counts as one affected version', () => {
  const advisories = { 'pkg-a': { severity: 'high' } };
  assert.deepEqual(auditSummary(makeReport(advisories, { high: 1 })), {
    blocked: true,
    critical: 0,
    high: 1,
    moderate: 0,
    low: 0,
    info: 0,
  });
});

test('findings with empty paths succeed and count as one affected version', () => {
  const advisories = { 'pkg-a': { severity: 'high', findings: [finding('1.0.0', [])] } };
  assert.deepEqual(auditSummary(makeReport(advisories, { high: 1 })), {
    blocked: true,
    critical: 0,
    high: 1,
    moderate: 0,
    low: 0,
    info: 0,
  });
});

test('each severity is tallied into its own bucket', () => {
  const advisories = {
    'pkg-a': { severity: 'critical', findings: [finding('1.0.0', ['pkg-a'])] },
    'pkg-b': {
      severity: 'moderate',
      findings: [finding('1.0.0', ['pkg-b']), finding('1.1.0', ['pkg-b'])],
    },
    'pkg-c': { severity: 'low', findings: [finding('1.0.0', [])] },
    'pkg-d': { severity: 'info', findings: [finding('1.0.0', [])] },
  };
  const result = auditSummary(makeReport(advisories, { critical: 1, moderate: 2, low: 1, info: 1 }));
  assert.deepEqual(result, { blocked: true, critical: 1, high: 0, moderate: 2, low: 1, info: 1 });
});

test('invalid reports throw stable errors per category without fixture text', () => {
  const sparseFindings = [finding('1.0.0', ['pkg-a']), ,];
  const sparsePaths = [, 'pkg-a'];
  const invalid = [
    null,
    undefined,
    'report',
    { metadata: { totalDependencies: 10, vulnerabilities: { ...ZERO_COUNTS } } },
    { advisories: {} },
    { metadata: 'report', advisories: {} },
    { metadata: { totalDependencies: 10 }, advisories: {} },
    { metadata: { totalDependencies: 10, vulnerabilities: 'none' }, advisories: {} },
    { metadata: { totalDependencies: 10, vulnerabilities: { ...ZERO_COUNTS } }, advisories: 'none' },
    makeReport({ 'pkg-a': null }),
    makeReport({ 'pkg-a': {} }),
    makeReport({ 'pkg-a': { severity: 'urgent', findings: [] } }),
    makeReport({ 'pkg-a': { severity: 7, findings: [] } }),
    makeReport({ 'pkg-a': { severity: 'high', findings: '1.0.0' } }),
    makeReport({ 'pkg-a': { severity: 'high', findings: ['1.0.0'] } }),
    makeReport({ 'pkg-a': { severity: 'high', findings: [null] } }),
    makeReport({ 'pkg-a': { severity: 'high', findings: sparseFindings } }),
    makeReport({ 'pkg-a': { severity: 'high', findings: [{ paths: ['pkg-a'] }] } }),
    makeReport({ 'pkg-a': { severity: 'high', findings: [{ version: '  ', paths: [] }] } }),
    makeReport({ 'pkg-a': { severity: 'high', findings: [{ version: 1, paths: [] }] } }),
    makeReport({ 'pkg-a': { severity: 'high', findings: [{ version: '1.0.0', paths: 'pkg-a' }] } }),
    makeReport({ 'pkg-a': { severity: 'high', findings: [{ version: '1.0.0', paths: ['  '] }] } }),
    makeReport({ 'pkg-a': { severity: 'high', findings: [{ version: '1.0.0', paths: [7] }] } }),
    makeReport({ 'pkg-a': { severity: 'high', findings: [{ version: '1.0.0', paths: sparsePaths }] } }),
  ];

  const malformed = [];
  for (const input of invalid) {
    const error = thrownBy(input);
    assert.ok(error instanceof Error, 'expected auditSummary to throw an Error');
    assert.equal(typeof error.message, 'string');
    assert.ok(error.message.length > 0, 'error message must not be empty');
    for (const fragment of ['pkg-a', 'pkg-b', '1.0.0', '2.0.0', 'urgent']) {
      assert.ok(!error.message.includes(fragment), `error message must not leak ${fragment}`);
    }
    assert.equal(thrownBy(input).message, error.message);
    const findings = input?.advisories?.['pkg-a']?.findings;
    if (Array.isArray(findings) && findings.length > 0) malformed.push(findings);
  }
  // Do not let a count mismatch mask an unvalidated finding.
  for (const findings of malformed) {
    assert.throws(() => auditSummary(makeReport(
      { id: { severity: 'high', findings } }, { high: findings.length }
    )), /^Error: Malformed advisory finding/);
  }
  const rejectedVersion = version => thrownBy(makeReport(
    { id: { severity: 'high', findings: [finding(version)] } }, { high: 1 }
  )).message;
  assert.equal(rejectedVersion(17), rejectedVersion({ label: 'not-public' }));
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { verifyContext } from './audit-context.mjs';

const SECRET_EXCLUSIONS = [
  '**/.env',
  '**/.env.*',
  '**/.npmrc',
  '**/.git',
  '**/*.log',
  '**/*.key',
  '**/*.pem',
  '**/*.p12',
  '**/*.pfx',
  '**/.vercel',
];

const UNIGNORES = [
  '!apps/web/.next/standalone/**',
  '!apps/web/.next/static/**',
  '!apps/web/public/**',
];

const NORMAL = [
  '# normal build context',
  '**/node_modules',
  '**/.next',
  '**/dist',
  '**/*.tsbuildinfo',
  ...SECRET_EXCLUSIONS,
].join('\n');

const PREBUILT = ['**', ...UNIGNORES, ...SECRET_EXCLUSIONS].join('\n');

function assertRejects(normal, prebuilt) {
  assert.throws(() => verifyContext(normal, prebuilt), Error);
}

function failureMessage(fn) {
  try {
    fn();
  } catch (error) {
    assert.ok(error instanceof Error);
    return error.message;
  }
  return assert.fail('expected verifyContext to throw');
}

test('accepts valid contexts with CRLF, blanks, comments, and extra positive excludes', () => {
  assert.equal(verifyContext(NORMAL, PREBUILT), true);
  assert.equal(verifyContext(`${NORMAL}\n`, `${PREBUILT}\n`), true);

  const crlfNormal = [
    '',
    '#   indented comment',
    '   ',
    '**/node_modules   ',
    '**/.next',
    '# mid-file comment',
    '**/dist',
    '**/*.tsbuildinfo',
    ...SECRET_EXCLUSIONS,
    '**/coverage',
    '',
  ].join('\r\n');
  const crlfPrebuilt = [
    '# prebuilt build context',
    '',
    '**',
    ...UNIGNORES,
    '# secrets last',
    ...SECRET_EXCLUSIONS,
    '**/extra-positive-exclude',
  ].join('\r\n');

  assert.equal(verifyContext(crlfNormal, crlfPrebuilt), true);
});

test('rejects normal contexts with missing or wrong required excludes', () => {
  for (const wrong of [
    NORMAL.replace('**/node_modules\n', ''),
    NORMAL.replace('**/.next\n', '**/build\n'),
    NORMAL.replace('**/dist\n', 'dist\n'),
    NORMAL.replace('**/*.tsbuildinfo\n', '**/*.tsbuildinfo.bak\n'),
    NORMAL.replace('**/.npmrc\n', ''),
    NORMAL.replace('**/.env.*\n', '.env.*\n'),
  ]) {
    assertRejects(wrong, PREBUILT);
  }
});

test('rejects any negation in the normal context', () => {
  assertRejects(`${NORMAL}\n!docs/**`, PREBUILT);
  assertRejects(['!docs/**', ...NORMAL.split('\n')].join('\n'), PREBUILT);
});

test('rejects prebuilt contexts without the leading ** wildcard', () => {
  assertRejects(NORMAL, [...UNIGNORES, ...SECRET_EXCLUSIONS].join('\n'));
  assertRejects(NORMAL, ['**/apps', ...UNIGNORES, ...SECRET_EXCLUSIONS].join('\n'));
  assertRejects(NORMAL, '');
});

test('rejects unrelated or duplicated re-include rules', () => {
  assertRejects(NORMAL, ['**', ...UNIGNORES, '!docs/**', ...SECRET_EXCLUSIONS].join('\n'));
  assertRejects(NORMAL, ['**', UNIGNORES[0], UNIGNORES[0], UNIGNORES[1], UNIGNORES[2], ...SECRET_EXCLUSIONS].join('\n'));
  assertRejects(NORMAL, ['**', '!apps/web/.env', ...UNIGNORES, ...SECRET_EXCLUSIONS].join('\n'));
});

test('rejects re-include rules listed out of order', () => {
  assertRejects(NORMAL, ['**', UNIGNORES[1], UNIGNORES[0], UNIGNORES[2], ...SECRET_EXCLUSIONS].join('\n'));
});

test('rejects secret excludes placed before the last re-include rule', () => {
  assertRejects(NORMAL, ['**', ...SECRET_EXCLUSIONS, ...UNIGNORES].join('\n'));
  assertRejects(
    NORMAL,
    ['**', UNIGNORES[0], SECRET_EXCLUSIONS[0], UNIGNORES[1], UNIGNORES[2], ...SECRET_EXCLUSIONS.slice(1)].join('\n'),
  );
});

test('rejects missing or inexact prebuilt secret excludes', () => {
  assertRejects(NORMAL, ['**', ...UNIGNORES, ...SECRET_EXCLUSIONS.slice(1)].join('\n'));
  assertRejects(
    NORMAL,
    ['**', ...UNIGNORES, ...SECRET_EXCLUSIONS.map((rule) => (rule === '**/*.pem' ? '*.pem' : rule))].join('\n'),
  );
});

test('rejects non-string arguments', () => {
  for (const bad of [undefined, null, 0, {}, [], () => '**']) {
    assertRejects(bad, PREBUILT);
    assertRejects(NORMAL, bad);
  }
});

test('never echoes input in static error messages', () => {
  const marker = 'PRIVATE-MARKER-9f3e-do-not-log';
  assert.equal(verifyContext(`${NORMAL}\n#${marker}`, PREBUILT), true);

  for (const [normal, prebuilt] of [
    [`${NORMAL}\n!${marker}`, PREBUILT],
    [`${NORMAL}\n${marker}\n!${marker}`, PREBUILT],
    [NORMAL, ['**', `!${marker}`, ...UNIGNORES, ...SECRET_EXCLUSIONS].join('\n')],
    [NORMAL, ['**', ...UNIGNORES, marker].join('\n')],
    [NORMAL, ['**', ...UNIGNORES, ...SECRET_EXCLUSIONS, `!${marker}`].join('\n')],
  ]) {
    const message = failureMessage(() => verifyContext(normal, prebuilt));
    assert.equal(message.includes(marker), false);
    assert.equal(message.includes('PRIVATE-MARKER'), false);
    assert.equal(message.includes('9f3e'), false);
  }
});

test('uses one static message per failure category', () => {
  assert.equal(failureMessage(() => verifyContext(null, PREBUILT)), failureMessage(() => verifyContext(NORMAL, 42)));
  assert.equal(
    failureMessage(() => verifyContext(`${NORMAL}\n!a`, PREBUILT)),
    failureMessage(() => verifyContext(`${NORMAL}\n!b`, PREBUILT)),
  );
});

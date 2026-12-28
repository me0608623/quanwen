const SECRET_EXCLUSIONS = Object.freeze([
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
]);

const NORMAL_REQUIRED = Object.freeze([
  '**/node_modules',
  '**/.next',
  '**/dist',
  '**/*.tsbuildinfo',
]);

const PREBUILT_UNIGNORES = Object.freeze([
  '!apps/web/.next/standalone/**',
  '!apps/web/.next/static/**',
  '!apps/web/public/**',
]);

const MESSAGES = Object.freeze({
  input: 'verifyContext requires dockerignore text strings',
  normalNegation: 'normal context must not contain negation rules',
  normalRequired: 'normal context must exclude node_modules, .next, dist, and tsbuildinfo',
  prebuiltPrefix: 'prebuilt context must start with the ** wildcard',
  prebuiltUnignore: 'prebuilt context must only re-include the web standalone, static, and public assets',
  prebuiltOrder: 'prebuilt context must list the web re-include rules in the required order',
  secrets: 'contexts must exclude secret files after the last re-include rule',
});

function fail(category) {
  throw new Error(MESSAGES[category]);
}

function activeDirectives(text) {
  return text
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '' && !line.startsWith('#'));
}

function assertSecretExclusions(directives, afterIndex) {
  for (const exclusion of SECRET_EXCLUSIONS) {
    if (directives.lastIndexOf(exclusion) < afterIndex) {
      fail('secrets');
    }
  }
}

function verifyNormal(text) {
  const directives = activeDirectives(text);
  if (directives.some((directive) => directive.startsWith('!'))) {
    fail('normalNegation');
  }
  for (const required of NORMAL_REQUIRED) {
    if (!directives.includes(required)) {
      fail('normalRequired');
    }
  }
  assertSecretExclusions(directives, 0);
}

function verifyPrebuilt(text) {
  const directives = activeDirectives(text);
  if (directives[0] !== '**') {
    fail('prebuiltPrefix');
  }
  const negations = directives.filter((directive) => directive.startsWith('!'));
  if (negations.length !== PREBUILT_UNIGNORES.length) {
    fail('prebuiltUnignore');
  }
  if (negations.some((rule, index) => rule !== PREBUILT_UNIGNORES[index])) {
    const sorted = [...negations].sort();
    const expected = [...PREBUILT_UNIGNORES].sort();
    fail(sorted.every((rule, index) => rule === expected[index]) ? 'prebuiltOrder' : 'prebuiltUnignore');
  }
  const lastUnignore = directives.lastIndexOf(PREBUILT_UNIGNORES[PREBUILT_UNIGNORES.length - 1]);
  assertSecretExclusions(directives, lastUnignore + 1);
}

export function verifyContext(normal, prebuilt) {
  if (typeof normal !== 'string' || typeof prebuilt !== 'string') {
    fail('input');
  }
  verifyNormal(normal);
  verifyPrebuilt(prebuilt);
  return true;
}

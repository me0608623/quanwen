import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { parse } from 'yaml';
import { verifyContext } from './audit-context.mjs';
import { verifyGate } from './audit-gates.mjs';

function workflow(name) {
  try {
    const path = new URL(`../.github/workflows/${name}.yml`, import.meta.url);
    return parse(readFileSync(path, 'utf8'), {
      uniqueKeys: true, maxAliasCount: 0, logLevel: 'error',
    });
  } catch {
    throw new Error('Cannot validate workflow configuration');
  }
}

for (const [name, jobs] of [
  ['ci', ['typecheck', 'lint', 'test', 'build', 'e2e', 'docker-web']],
  ['preview-quality', ['isolated', 'regression']],
  ['render-api-deploy', ['deploy-api']],
]) {
  test(`${name} gates builds and deployments on the dependency audit`, () => {
    assert.equal(verifyGate(workflow(name), jobs), jobs.length);
  });
}

test('the reusable audit runs daily and stops on installation and scan failures', () => {
  const spec = workflow('dependency-audit');
  assert.ok(Object.hasOwn(spec.on, 'workflow_call'));
  assert.ok(spec.on.schedule.some(({cron}) => /^\d+ \d+ \* \* \*$/.test(cron)));
  assert.deepEqual(spec.permissions, {contents: 'read'});
  const job = spec.jobs.dependencies;
  for (const entry of [job, ...job.steps]) {
    for (const key of ['if', 'continue-on-error', 'permissions']) {
      assert.ok(!Object.hasOwn(entry, key));
    }
  }
  const runs = job.steps.map(step => step.run);
  const install = runs.indexOf('pnpm install --frozen-lockfile --ignore-scripts');
  const validate = runs.indexOf('node --test scripts/audit-workflows.test.mjs');
  const audit = runs.indexOf('node scripts/security-audit.mjs');
  assert.ok(install >= 0 && install < validate && validate < audit);
});

test('Docker build contexts isolate prebuilt artifacts and exclude local configuration', () => {
  const read = file => readFileSync(new URL('../' + file, import.meta.url), 'utf8');
  assert.equal(verifyContext(
    read('.dockerignore'), read('apps/web/Dockerfile.prebuilt.dockerignore'),
  ), true);
});

test('API runtime takes dependency trees from the offline production install', () => {
  const file = new URL('../apps/api/Dockerfile', import.meta.url);
  const docker = readFileSync(file, 'utf8');
  const lines = docker.split(/\r?\n/).map(line => line.trim());
  const stage = lines.indexOf('FROM deps AS runtime-deps');
  const install = lines.indexOf('RUN pnpm install --prod --offline --frozen-lockfile --ignore-scripts');
  const builder = lines.indexOf('FROM base AS builder');
  const runner = lines.findIndex(line => /^FROM \S+ AS runner$/.test(line));
  assert.ok(stage >= 0 && stage < install && install < builder && builder < runner);
  const runtime = lines.slice(runner);
  for (const tree of ['node_modules', 'apps/api/node_modules', 'packages']) {
    assert.ok(runtime.includes('COPY --from=runtime-deps --chown=nestjs:nodejs /runtime/' + tree + ' ./' + tree));
  }
  const check = runtime.findIndex(line => line.startsWith('RUN ') && line.endsWith('node /audit/audit-api-runner.mjs'));
  const audit = lines.indexOf('FROM scratch AS runner-audit');
  assert.ok(audit > builder && audit < runner);
  assert.deepEqual(lines.slice(audit + 1, runner).filter(line => line && !line.startsWith('#')), [
    'COPY --chmod=0444 scripts/audit-api-runner.mjs scripts/audit-runtime.mjs /',
  ]);
  assert.equal(runtime[check], 'RUN --mount=type=bind,from=runner-audit,target=/audit,readonly node /audit/audit-api-runner.mjs');
  assert.ok(runtime.indexOf('USER nestjs') >= 0 && runtime.indexOf('USER nestjs') < check);
  assert.ok(check < runtime.indexOf('CMD ["node", "dist/main.js"]'));
});

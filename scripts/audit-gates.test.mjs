import test from 'node:test';
import assert from 'node:assert/strict';
import { verifyGate } from './audit-gates.mjs';

const AUDIT_USES = './.github/workflows/dependency-audit.yml';

const makeWorkflow = () => ({
  permissions: { contents: 'read' },
  jobs: {
    audit: { uses: AUDIT_USES },
    build: { needs: 'audit' },
    ship: { needs: ['audit'] },
  },
});

test('verifyGate returns the number of required jobs', () => {
  assert.equal(verifyGate(makeWorkflow(), ['build', 'ship']), 2);
  assert.equal(verifyGate(makeWorkflow(), ['ship']), 1);
});

test('verifyGate allows unrelated jobs and extra fields', () => {
  const workflow = makeWorkflow();
  workflow.name = 'ci';
  workflow.on = ['push'];
  workflow.jobs.audit.name = 'Dependency audit';
  workflow.jobs.audit['timeout-minutes'] = 15;
  workflow.jobs.build.steps = [{ run: 'npm test' }];
  workflow.jobs.lint = { steps: [{ run: 'npm run lint' }] };
  assert.equal(verifyGate(workflow, ['build', 'ship']), 2);
});

test('verifyGate rejects non-record workflows', () => {
  for (const workflow of [undefined, null, [], 'workflow', 42]) {
    assert.throws(() => verifyGate(workflow, ['build']), Error);
  }
});

const breaches = [
  ['the audit job is missing', (w) => { delete w.jobs.audit; }],
  ['audit uses is missing', (w) => { delete w.jobs.audit.uses; }],
  ['audit uses an alternate workflow', (w) => { w.jobs.audit.uses = './other.yml'; }],
  ['audit defines needs', (w) => { w.jobs.audit.needs = 'build'; }],
  ['audit defines if', (w) => { w.jobs.audit.if = 'always()'; }],
  ['audit defines continue-on-error', (w) => { w.jobs.audit['continue-on-error'] = true; }],
  ['audit defines permissions', (w) => { w.jobs.audit.permissions = { contents: 'read' }; }],
  ['audit defines secrets', (w) => { w.jobs.audit.secrets = { token: 'synthetic' }; }],
  ['the audit job is an array', (w) => { w.jobs.audit = [AUDIT_USES]; }],
  ['permissions are missing', (w) => { delete w.permissions; }],
  ['permissions grant write access', (w) => { w.permissions.contents = 'write'; }],
  ['permissions add another scope', (w) => { w.permissions.actions = 'read'; }],
  ['permissions are an array', (w) => { w.permissions = ['read']; }],
  ['jobs are missing', (w) => { delete w.jobs; }],
  ['jobs are an array', (w) => { w.jobs = []; }],
  ['a required job is missing', (w) => { delete w.jobs.ship; }],
  ['a gated job omits needs', (w) => { delete w.jobs.build.needs; }],
  ['a gated job needs another job', (w) => { w.jobs.build.needs = 'lint'; }],
  ['a gated job needs extra jobs', (w) => { w.jobs.ship.needs = ['audit', 'lint']; }],
  ['a gated job defines if', (w) => { w.jobs.build.if = 'always()'; }],
  ['a gated job defines continue-on-error', (w) => { w.jobs.build['continue-on-error'] = true; }],
  ['a gated job defines permissions', (w) => { w.jobs.build.permissions = { contents: 'read' }; }],
  ['a gated job is an array', (w) => { w.jobs.build = ['audit']; }],
];

for (const [name, breach] of breaches) {
  test(`verifyGate throws when ${name}`, () => {
    const workflow = makeWorkflow();
    breach(workflow);
    assert.throws(() => verifyGate(workflow, ['build', 'ship']), Error);
  });
}

test('verifyGate rejects malformed required job lists', () => {
  const invalidRequiredJobs = [
    undefined,
    null,
    'build',
    {},
    [],
    new Array(2),
    ['build', , 'ship'],
    ['build', 'build'],
    ['build', ''],
    ['build', 7],
    ['build', 'audit'],
  ];
  for (const requiredJobs of invalidRequiredJobs) {
    assert.throws(() => verifyGate(makeWorkflow(), requiredJobs), Error);
  }
});

test('verifyGate rejects inherited audit jobs, required jobs, and permissions', () => {
  const inheritedAudit = makeWorkflow();
  inheritedAudit.jobs = Object.assign(Object.create({ audit: { uses: AUDIT_USES } }), {
    build: { needs: 'audit' },
    ship: { needs: ['audit'] },
  });
  assert.throws(() => verifyGate(inheritedAudit, ['build', 'ship']), Error);

  const inheritedShip = makeWorkflow();
  delete inheritedShip.jobs.ship;
  Object.setPrototypeOf(inheritedShip.jobs, { ship: { needs: ['audit'] } });
  assert.throws(() => verifyGate(inheritedShip, ['build', 'ship']), Error);

  const inheritedPermissions = makeWorkflow();
  delete inheritedPermissions.permissions;
  Object.setPrototypeOf(inheritedPermissions, { permissions: { contents: 'read' } });
  assert.throws(() => verifyGate(inheritedPermissions, ['build', 'ship']), Error);
});

test('verifyGate reports a static error message', () => {
  const workflow = makeWorkflow();
  workflow.jobs.audit.uses = 'https://example.invalid/untrusted.yml';
  workflow.jobs.build.needs = 'untrusted-job';
  assert.throws(() => verifyGate(workflow, ['build']), (error) => {
    assert.ok(error instanceof Error);
    assert.ok(error.message.length > 0);
    assert.ok(!error.message.includes('untrusted'));
    return true;
  });
});

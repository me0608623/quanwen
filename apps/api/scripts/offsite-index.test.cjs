'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'),
  path = require('node:path'),
  os = require('node:os');
const { execFileSync } = require('node:child_process');
const { createHash } = require('node:crypto');
test('one immutable binding, resume only by id and only after verification', (t) => {
  const HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'test-qw-index-'));
  t.after(() => fs.rmSync(HOME, { recursive: true, force: true }));
  const root = path.join(HOME, '.local/share/quanwen-preview-backup');
  fs.mkdirSync(root, { recursive: true, mode: 0o700 });
  const now = new Date(Date.now() - 1000);
  const name = (d) => 'snapshot-' + d.toISOString().replace(/\D/g, '') + '.qwb';
  const digest = createHash('sha256').update('abc').digest('hex');
  const args = [name(now), digest, '3', '83'],
    id = 'example-cloud-id';
  const run = (action, ...params) =>
    JSON.parse(
      execFileSync(process.execPath, [path.join(__dirname, 'offsite-index.cjs'), action, ...params], {
        env: { HOME },
        stdio: 'pipe',
      }),
    );
  const go = (action, ...more) => run(action, ...args, ...more);
  const file = path.join(root, args[0]);
  fs.writeFileSync(file, 'abc', { mode: 0o600 });
  assert.deepEqual(go('lookup'), { step: 'new' });
  assert.throws(() => go('bind', id));
  go('reserve');
  assert.throws(() => go('reserve'));
  assert.throws(() => go('verified', id));
  assert.equal(go('lookup').step, 'reserve');
  go('bind', id);
  assert.equal(go('lookup').id, id);
  assert.throws(() => go('bind', id + '2'));
  assert.throws(() => go('restored', id));
  go('verified', id);
  assert.deepEqual(run('health'), { verified: now.toISOString(), restored: null, tables: null });
  go('restored', id);
  assert.equal(go('restored', id).step, 'restored');
  assert.deepEqual(run('health'), { verified: now.toISOString(), restored: now.toISOString(), tables: 83 });
  const old = name(new Date(Date.now() - 27 * 3600000));
  fs.writeFileSync(path.join(root, old), 'abc', { mode: 0o600 });
  assert.throws(() => run('reserve', old, ...args.slice(1)));
  assert.throws(() => run('lookup', args[0], digest, '3', '82'));
  fs.chmodSync(file, 0o644);
  assert.throws(() => go('lookup'));
  fs.chmodSync(file, 0o600);
  fs.writeFileSync(file, 'def');
  assert.throws(() => go('lookup'));
  fs.chmodSync(path.join(root, 'offsite', args[0] + '.bind.json'), 0o644);
  assert.throws(() => run('health'));
});

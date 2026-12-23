// No npm dependencies. Only the pinned preview role and schema, never a URL
// from the shell. The scheduler installs a private copy outside the checkout.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { homedir } = require('node:os');
const { createInterface } = require('node:readline');
const { spawn, spawnSync } = require('node:child_process');
const { createHash, randomBytes, createCipheriv, createDecipheriv } = require('node:crypto');
const assert = require('node:assert/strict');
const project = 'ocjpoevqxedjglxarteh';
const cloud = path.join(homedir(), '.local/share/quanwen-cloud-preview', project);
const store = path.join(homedir(), '.local/share/quanwen-preview-backup');
const keyFile = path.join(homedir(), '.config/quanwen-preview-backup/backup.key');
const pg = path.join(cloud, 'pg');
const MAGIC = Buffer.from('QWBACKUP1:' + project + '\n');
const environment = { PATH: process.env.PATH, HOME: homedir(), LC_ALL: 'C' };
const flags = ['psql', '-X', '-qAt', '-v', 'ON_ERROR_STOP=1'];
const limit = 256 * 1024 * 1024;
const identity = `SET search_path TO qw_preview;
SELECT 1 / (count(*)=1)::int FROM qw_preview.preview_identity
WHERE current_user='qw_preview_app' AND current_schema()='qw_preview'
AND project_ref='${project}' AND NOT has_table_privilege(current_user,
 'qw_preview.preview_identity','INSERT,UPDATE,DELETE,TRUNCATE')
AND NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname=current_user
  AND (rolsuper OR rolcreatedb OR rolcreaterole OR rolbypassrls));`;
const manifest = String.raw`SET TIME ZONE 'UTC';
SET DateStyle = 'ISO, YMD';
SELECT format($sql$
 SELECT %L, count(*), encode(sha256(convert_to(coalesce(string_agg(h, '' ORDER BY h COLLATE "C"), ''),'UTF8')),'hex')
 FROM (SELECT encode(sha256(convert_to(to_jsonb(t)::text,'UTF8')),'hex') h FROM qw_preview.%I t) AS signatures;
$sql$, tablename, tablename)
FROM pg_tables WHERE schemaname='qw_preview' AND tablename<>'mutual_private_images' ORDER BY tablename COLLATE "C"
\gexec
`;

function call(file, args, input, cwd = cloud) {
  const res = spawnSync(file, args, {
    env: environment,
    cwd,
    input,
    maxBuffer: limit,
    timeout: 240000,
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  if (res.error || res.status !== 0) throw Error('Subprocess failed');
  return res.stdout;
}
function checkManifest(lines, extended = false) {
  assert(lines.every((l) => /^[a-z_0-9]+\|\d+\|[a-f0-9]{64}$/.test(l)));
  for (const table of [
    'preview_identity',
    'users',
    'surveys',
    'survey_responses',
    'recovery_jobs',
    'preview_reward_checks',
    'wallets',
    'transactions',
    'journal_entries',
    ...(extended ? ['survey_ai_reports','external_reports','external_campaigns','external_samples',
      'external_tickets','user_coupons','coupon_redemptions'] : []),
  ])
    assert(lines.some((l) => l.startsWith(table + '|')));
}
async function capture() {
  // Hold this exact read-only snapshot until pg_dump imports and finishes it.
  const session = spawn(pg, flags, {
    cwd: cloud,
    env: environment,
    stdio: ['pipe', 'pipe', 'ignore'],
    timeout: 300000,
  });
  const closed = new Promise((resolve) => {
    session.on('error', () => resolve(false));
    session.on('close', (c) => resolve(c === 0));
  });
  session.stdin.on('error', () => session.kill());
  const lines = createInterface({ input: session.stdout });
  try {
    session.stdin.write(`BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
${identity}
${manifest}
SELECT 'snapshot:' || pg_export_snapshot();
`);
    const sums = [];
    for await (const line of lines) {
      if (!sums.length && line === '1') continue;
      if (!line.startsWith('snapshot:')) {
        sums.push(line);
        continue;
      }
      const snapshot = line.slice(9);
      assert.match(snapshot, /^[a-fA-F0-9]+-[a-fA-F0-9]+-\d+$/);
      checkManifest(sums, true);
      const dump = call(pg, [
        'pg_dump',
        '--no-owner',
        '--no-privileges',
        '--schema=qw_preview',
        '--exclude-table-data=qw_preview.mutual_private_images',
        '--format=custom',
        '--snapshot=' + snapshot,
      ]);
      session.stdin.end('ROLLBACK;\n');
      assert(await closed);
      assert.equal(dump.subarray(0, 5).toString(), 'PGDMP');
      return { sums, dump };
    }
    throw Error('No snapshot');
  } finally {
    if (session.exitCode === null) session.kill();
    lines.close();
  }
}
function seal({ sums, dump }, key) {
  const nonce = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, nonce);
  cipher.setAAD(MAGIC);
  const header = cipher.update(JSON.stringify(sums) + '\n');
  const body = cipher.update(dump);
  const tail = cipher.final();
  return Buffer.concat([MAGIC, nonce, cipher.getAuthTag(), header, body, tail]);
}
function open(bytes, key) {
  assert(bytes.subarray(0, MAGIC.length).equals(MAGIC));
  const data = bytes.subarray(MAGIC.length);
  const decipher = createDecipheriv('aes-256-gcm', key, data.subarray(0, 12));
  decipher.setAAD(MAGIC);
  decipher.setAuthTag(data.subarray(12, 28));
  const plain = Buffer.concat([decipher.update(data.subarray(28)), decipher.final()]);
  const offset = plain.indexOf(10);
  assert(offset > 0);
  const sums = JSON.parse(plain.subarray(0, offset).toString());
  checkManifest(sums);
  return { sums, dump: plain.subarray(offset + 1) };
}
function verify(bytes, key, extended = false) {
  const { sums, dump } = open(bytes, key);
  if (extended) checkManifest(sums, true);
  const scratch = fs.mkdtempSync(path.join(store, 'verify-'));
  try {
    const sql = path.join(scratch, 'check.sql');
    fs.writeFileSync(sql, manifest, { flag: 'wx', mode: 0o600 });
    const actual = call(
      '/bin/bash',
      [path.join(__dirname, 'isolated-postgres.sh'), 'verify', sql],
      dump,
      store,
    );
    assert.deepEqual(actual.toString().trim().split('\n'), sums);
    return sums.length;
  } finally {
    fs.rmSync(scratch, { recursive: true, force: true });
  }
}

function archives() {
  return fs
    .readdirSync(store)
    .filter((n) => /^snapshot-\d{17}\.qwb$/.test(n))
    .sort()
    .reverse();
}
// Publish only aggregate coverage. No cloud IDs, checksums, paths or secrets.
function publishHealth() {
  const { verified, restored, tables } = require('./offsite-index.cjs').health();
  const stamp = (s) => s === null ? 'NULL' : "'" + new Date(s).toISOString() + "'::timestamptz";
  assert(tables === null || Number.isSafeInteger(tables));
  call(pg,flags,`BEGIN;
${identity}
UPDATE preview_dr_health SET observed_at=now(), verified=${stamp(verified)}, restored=${stamp(restored)},
  tables_checked=${tables ?? 'NULL'} WHERE singleton;
COMMIT;\n`);
}
function record(ok, total, phase) {
  assert(['capture', 'restore', 'save', 'key', 'report', 'complete'].includes(phase));
  assert(Number.isSafeInteger(total));
  call(
    pg,
    flags,
    `BEGIN;
${identity}
INSERT INTO preview_backup_runs(ok,tables_checked,phase) VALUES (${ok},${total},'${phase}');
DELETE FROM preview_backup_runs WHERE phase<>'installed' AND finished_at<now()-interval '90 days';
COMMIT;\n`,
  );
}
function privateDir(dir) {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const st = fs.lstatSync(dir);
  assert(st.isDirectory() && st.uid === process.getuid() && !(st.mode & 0o077));
}
function readKey() {
  const st = fs.lstatSync(keyFile);
  assert(st.isFile() && st.size === 32 && st.uid === process.getuid() && !(st.mode & 0o077));
  return fs.readFileSync(keyFile);
}
// The offsite copy is always an authenticated, fully restored .qwb. Never
// accept an arbitrary path for upload or expose the key or the archive bytes.
function checkArchive(mode, supplied) {
  const transfer = mode === 'offsite';
  assert(!transfer || !supplied);
  const name = supplied ? path.basename(supplied) : archives()[0];
  assert(name && /^snapshot-\d{17}\.qwb$/.test(name));
  const source = supplied ? path.resolve(supplied) : path.join(store, name);
  const st = fs.lstatSync(source);
  assert(st.isFile() && st.size <= limit + 1024 * 1024);
  if (transfer) {
    assert(st.uid === process.getuid() && !(st.mode & 0o077));
    assert(st.mtimeMs <= Date.now() && Date.now() - st.mtimeMs < 26 * 3600000);
  }
  const archive = fs.readFileSync(source);
  const tables = verify(archive, readKey(), transfer);
  if (!transfer) {
    console.log('Verified', name, tables, 'tables');
    return;
  }
  const sha256 = createHash('sha256').update(archive).digest('hex');
  console.log(JSON.stringify({ source, name, tables, size: archive.length, sha256 }));
}
async function main(mode) {
  process.umask(0o077);
  assert(['run', 'drill', 'verify', 'offsite','publish-health'].includes(mode));
  assert(process.argv.length === 3 || (mode === 'verify' && process.argv.length === 4));
  privateDir(store);
  if (mode === 'publish-health') return publishHealth();
  if (mode === 'verify' || mode === 'offsite') return checkArchive(mode, process.argv[3]);
  let phase = 'key';
  let pending;
  try {
    const config = JSON.parse(fs.readFileSync(path.join(cloud, 'preview.json'), 'utf8'));
    assert.equal(config.QW_TEST_PROJECT_REF, project);
    let key;
    if (mode === 'run') {
      privateDir(path.dirname(keyFile));
      if (!fs.existsSync(keyFile)) {
        // Never silently lose the ability to decrypt earlier archives.
        assert.equal(archives().length, 0);
        fs.writeFileSync(keyFile, randomBytes(32), { flag: 'wx', flush: true, mode: 0o600 });
      }
      key = readKey();
    } else key = randomBytes(32);
    phase = 'capture';
    const data = await capture();
    const sealed = seal(data, key);
    if (mode === 'drill') {
      phase = 'restore';
      console.log('Read-only recovery drill:', verify(sealed, key), 'tables');
      const damaged = Buffer.from(sealed);
      damaged[damaged.length - 1] ^= 1;
      assert.throws(() => open(damaged, key));
      assert.throws(() => open(sealed, randomBytes(32)));
      console.log('Rejected damaged archive and wrong key');
      return;
    }
    phase = 'save';
    const stamp = new Date().toISOString().replace(/\D/g, '');
    const target = path.join(store, 'snapshot-' + stamp + '.qwb');
    pending = target + '.part';
    fs.writeFileSync(pending, sealed, { flag: 'wx', flush: true, mode: 0o600 });
    phase = 'restore';
    const checked = verify(fs.readFileSync(pending), key);
    phase = 'save';
    fs.renameSync(pending, target);
    for (const name of archives().slice(14)) fs.unlinkSync(path.join(store, name));
    phase = 'report';
    record(true, checked, 'complete');
    publishHealth();
    console.log('Saved and verified', path.basename(target), checked, 'tables');
  } catch {
    if (pending) fs.rmSync(pending, { force: true });
    if (mode === 'run') {
      try {
        record(false, 0, phase);
      } catch {
        /* local alert remains available when the server is offline */
      }
    }
    console.error('Preview backup failed at', phase);
    process.exitCode = 1;
  }
}
if (require.main === module)
  main(process.argv[2]).catch(() => {
    console.error('Preview backup or restore verification failed');
    process.exitCode = 1;
  });

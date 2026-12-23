// Immutable local receipts. A network timeout after reservation MUST NOT allow another upload.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { homedir } = require('node:os');
const { createHash, randomUUID } = require('node:crypto');
const root = path.join(homedir(), '.local/share/quanwen-preview-backup');
const dir = path.join(root, 'offsite');
const pattern = /^snapshot-(\d{17})\.qwb$/;
const validId = /^[\w-]{10,160}$/;
const steps = ['reserve', 'bind', 'verified', 'restored'];
function secure(file, directory = false) {
  const st = fs.lstatSync(file);
  assert(
    st.uid === process.getuid() &&
      (directory ? st.isDirectory() : st.isFile()) &&
      (st.mode & 0o777) === (directory ? 0o700 : 0o600),
  );
  return st;
}
function instant(name) {
  const [, d] = name.match(pattern);
  const date = new Date(
    Date.UTC(
      +d.slice(0, 4),
      +d.slice(4, 6) - 1,
      +d.slice(6, 8),
      +d.slice(8, 10),
      +d.slice(10, 12),
      +d.slice(12, 14),
      +d.slice(14),
    ),
  );
  assert.equal(date.toISOString().replace(/\D/g, ''), d);
  assert(date.getTime() <= Date.now());
  return date.toISOString();
}
function load(name) {
  const snapshot = instant(name);
  let receipt = null;
  const files = steps.map((step) => path.join(dir, name + '.' + step + '.json'));
  for (const [i, file] of files.entries()) {
    try {
      assert(secure(file).size < 1024);
    } catch (e) {
      if (e.code === 'ENOENT') continue;
      throw e;
    }
    const r = JSON.parse(fs.readFileSync(file, 'utf8'));
    assert.equal(i, receipt ? steps.indexOf(receipt.step) + 1 : 0);
    assert(r.step === steps[i] && r.name === name && r.snapshot === snapshot);
    assert(
      Number.isSafeInteger(r.size) &&
        r.size > 0 &&
        Number.isSafeInteger(r.tables) &&
        r.tables > 0 &&
        /^[0-9a-f]{64}$/.test(r.sha256),
    );
    assert(i === 0 ? r.id === null : validId.test(r.id));
    if (receipt)
      assert(
        r.size === receipt.size &&
          r.sha256 === receipt.sha256 &&
          r.tables === receipt.tables &&
          (!receipt.id || r.id === receipt.id),
      );
    receipt = r;
  }
  return receipt;
}
function init() {
  secure(root, true);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  secure(dir, true);
}
function health() {
  init();
  const names = [
    ...new Set(
      fs
        .readdirSync(dir)
        .filter((x) => x.endsWith('.json'))
        .map((x) => x.split('.qwb.')[0] + '.qwb'),
    ),
  ]
    .sort()
    .reverse();
  let verified = null,
    restored = null,
    tables = null;
  for (const name of names) {
    const r = load(name);
    assert(r);
    if (!verified && ['verified', 'restored'].includes(r.step)) verified = r.snapshot;
    if (r.step === 'restored') {
      restored = r.snapshot;
      tables = r.tables;
      break;
    }
  }
  return { verified, restored, tables };
}
function update(action, name, sha256, bytes, count, id = null) {
  init();
  const size = Number(bytes),
    tables = Number(count),
    snapshot = instant(name);
  assert(Date.now() - Date.parse(snapshot) < 26 * 3600000);
  assert(
    Number.isSafeInteger(tables) &&
      tables > 0 &&
      Number.isSafeInteger(size) &&
      size > 0 &&
      size < 257 * 1024 * 1024,
  );
  assert(/^[a-f0-9]{64}$/.test(sha256));
  const source = path.join(root, name);
  assert.equal(secure(source).size, size);
  assert.equal(createHash('sha256').update(fs.readFileSync(source)).digest('hex'), sha256);
  const prior = load(name);
  if (prior) assert(prior.sha256 === sha256 && prior.size === size && prior.tables === tables);
  if (action === 'lookup') return prior ?? { step: 'new' };
  const index = steps.indexOf(action);
  assert(index >= 0 && (index ? validId.test(id) : id === null));
  if (prior?.id) assert.equal(prior.id, id);
  if (prior && index > 0 && index <= steps.indexOf(prior.step)) return prior;
  assert.equal(index, prior ? steps.indexOf(prior.step) + 1 : 0);
  const file = path.join(dir, name + '.' + action + '.json'),
    temp = path.join(dir, randomUUID() + '.part');
  const receipt = { name, sha256, size, tables, id, snapshot, step: action };
  fs.writeFileSync(temp, JSON.stringify(receipt), { mode: 0o600, flag: 'wx', flush: true });
  try {
    fs.linkSync(temp, file);
    const fd = fs.openSync(dir, 'r');
    try {
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
  } finally {
    fs.unlinkSync(temp);
  }
  return receipt;
}
module.exports = { health, update };
if (require.main === module) {
  process.umask(0o077);
  try {
    const args = process.argv.slice(2);
    assert(args.length === (args[0] === 'health' ? 1 : ['lookup', 'reserve'].includes(args[0]) ? 5 : 6));
    console.log(JSON.stringify(args[0] === 'health' ? health() : update(...args)));
  } catch {
    console.error('異地索引無法確認，請停止上傳並核對備份與既有紀錄。');
    process.exitCode = 1;
  }
}

import test from 'node:test';
import assert from 'node:assert/strict';
import {verifySources} from './audit-lock.mjs';

const source = 'https://example.invalid/x.tgz';
const digest = 'sha512-' + Buffer.alloc(64).toString('base64');
const other = 'https://other.invalid/x.tgz';
const key = 'xlsx@' + source;

const makeLock = () => ({
  lockfileVersion: '9.0',
  importers: {
    'apps/api': {dependencies: {xlsx: {specifier: source, version: source}}}
  },
  packages: {
    [key]: {resolution: {integrity: digest, tarball: source}},
    'a@1': {resolution: {integrity: digest}}
  },
  snapshots: {[key]: {}}
});

const makeManifest = () => ({dependencies: {xlsx: source}});

const fails = (lock, manifest = makeManifest()) =>
  assert.throws(() => verifySources(lock, manifest, source, digest), Error);

test('counts packages in a valid lock', () => {
  assert.equal(verifySources(makeLock(), makeManifest(), source, digest), 2);
});

test('rejects wrong digest and tarball url', () => {
  const wrongDigest = makeLock();
  wrongDigest.packages[key].resolution.integrity =
    'sha512-' + Buffer.alloc(64, 1).toString('base64');
  fails(wrongDigest);
  const wrongUrl = makeLock();
  wrongUrl.packages[key].resolution.tarball = other;
  fails(wrongUrl);
});

test('rejects extra xlsx package', () => {
  const lock = makeLock();
  lock.packages['xlsx@1.0.0'] = {resolution: {integrity: digest}};
  fails(lock);
});

test('rejects other tarball', () => {
  const lock = makeLock();
  lock.packages['a@1'].resolution.tarball = other;
  fails(lock);
});

test('rejects malformed SRI', () => {
  for (const integrity of [
    'not-an-sri',
    'sha512-!!!',
    'sha512-' + Buffer.alloc(16).toString('base64')
  ]) {
    const lock = makeLock();
    lock.packages['a@1'].resolution.integrity = integrity;
    fails(lock);
  }
});

test('rejects missing importer', () => {
  const lock = makeLock();
  lock.importers = {};
  fails(lock);
});

test('rejects missing snapshot', () => {
  const lock = makeLock();
  delete lock.snapshots[key];
  fails(lock);
});

test('rejects bad structure', () => {
  for (const lock of [
    null,
    {},
    [],
    {...makeLock(), packages: null},
    {...makeLock(), importers: 'x'},
    {...makeLock(), snapshots: 7}
  ]) {
    fails(lock);
  }
  fails(makeLock(), null);
});

test('rejects inherited vendor key', () => {
  const lock = makeLock();
  const xlsx = lock.packages[key];
  delete lock.packages[key];
  Object.setPrototypeOf(lock.packages, {
    [key]: {...xlsx, resolution: {...xlsx.resolution, tarball: other}}
  });
  fails(lock);
});

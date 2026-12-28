const FAILURE = 'Package source verification failed';

function fail() {
  throw new Error(FAILURE);
}

function isRecord(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function own(obj, key) {
  return Object.hasOwn(obj, key);
}

function isCanonicalSha512(value) {
  if (typeof value !== 'string' || value.length !== 95 || !value.startsWith('sha512-')) return false;
  const b64 = value.slice(7);
  const buf = Buffer.from(b64, 'base64');
  return buf.length === 64 && buf.toString('base64') === b64;
}

function audit(lock, manifest, source, digest) {
  if (typeof source !== 'string' || source.length === 0) fail();
  if (!isCanonicalSha512(digest)) fail();

  if (!isRecord(lock)) fail();
  if (!own(lock, 'lockfileVersion') || lock.lockfileVersion !== '9.0') fail();

  if (!isRecord(manifest)) fail();
  if (!own(manifest, 'dependencies') || !isRecord(manifest.dependencies)) fail();
  if (!own(manifest.dependencies, 'xlsx') || manifest.dependencies.xlsx !== source) fail();

  if (!own(lock, 'importers') || !isRecord(lock.importers)) fail();
  if (!own(lock.importers, 'apps/api')) fail();
  const importer = lock.importers['apps/api'];
  if (!isRecord(importer)) fail();
  if (!own(importer, 'dependencies') || !isRecord(importer.dependencies)) fail();
  if (!own(importer.dependencies, 'xlsx')) fail();
  const dep = importer.dependencies.xlsx;
  if (!isRecord(dep)) fail();
  if (!own(dep, 'specifier') || dep.specifier !== source) fail();
  if (!own(dep, 'version') || dep.version !== source) fail();

  if (!own(lock, 'packages') || !isRecord(lock.packages)) fail();
  if (!own(lock, 'snapshots') || !isRecord(lock.snapshots)) fail();

  const key = 'xlsx@' + source;
  const names = Object.keys(lock.packages);
  for (const name of names) {
    if (name.startsWith('xlsx@') && name !== key) fail();
  }
  for (const name of Object.keys(lock.snapshots)) {
    if (name.startsWith('xlsx@') && name !== key) fail();
  }

  if (!own(lock.packages, key)) fail();
  const pkg = lock.packages[key];
  if (!isRecord(pkg) || !own(pkg, 'resolution') || !isRecord(pkg.resolution)) fail();
  const resolution = pkg.resolution;
  if (Object.keys(resolution).length !== 2) fail();
  if (!own(resolution, 'integrity') || resolution.integrity !== digest) fail();
  if (!own(resolution, 'tarball') || resolution.tarball !== source) fail();

  if (!own(lock.snapshots, key) || !isRecord(lock.snapshots[key])) fail();

  for (const name of names) {
    if (name === key) continue;
    const entry = lock.packages[name];
    if (!isRecord(entry) || !own(entry, 'resolution') || !isRecord(entry.resolution)) fail();
    const res = entry.resolution;
    if (Object.keys(res).length !== 1) fail();
    if (!own(res, 'integrity') || !isCanonicalSha512(res.integrity)) fail();
  }

  return names.length;
}

export function verifySources(lock, manifest, source, digest) {
  try {
    return audit(lock, manifest, source, digest);
  } catch {
    throw new Error(FAILURE);
  }
}

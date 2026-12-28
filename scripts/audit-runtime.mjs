/**
 * Verify that installed direct package names satisfy the declared
 * runtime dependencies of a manifest. Pure function for CI: no IO and error
 * messages never echo input values.
 * @param {object} manifest Record with an own non-empty `dependencies` record.
 * @param {string[]} installed Dense array of direct package names.
 * @returns {number} Count of declared runtime dependencies.
 * @throws {Error} With a static message when verification fails.
 */
export function verifyRuntime(manifest, installed) {
  const isRecord = (value) =>
    value !== null && typeof value === "object" && !Array.isArray(value);
  const fail = (message) => {
    throw new Error(message);
  };
  if (!isRecord(manifest)) fail("manifest must be a plain record");
  if (!Object.prototype.hasOwnProperty.call(manifest, "dependencies")) {
    fail("manifest must declare own dependencies");
  }
  const { dependencies } = manifest;
  if (!isRecord(dependencies)) fail("dependencies must be a record");
  const required = new Set(Object.keys(dependencies));
  if (required.size === 0) fail("dependencies must not be empty");
  const { devDependencies } = manifest;
  if (devDependencies !== undefined && !isRecord(devDependencies)) {
    fail("devDependencies must be a record");
  }
  if (!Array.isArray(installed)) fail("installed must be an array");
  const optional = Object.hasOwn(manifest, "optionalDependencies") ? manifest.optionalDependencies : {};
  if (!isRecord(optional)) fail("optionalDependencies must be a record");
  const seen = new Set();
  for (const name of installed) {
    if (typeof name !== "string") fail("installed entries must be strings");
    if (!required.has(name) && !Object.hasOwn(optional, name)) fail("installed contains an undeclared or dev-only package");
    if (seen.has(name)) fail("installed contains a duplicate package");
    seen.add(name);
  }
  for (const name of required) {
    if (!seen.has(name)) fail("installed is missing a declared runtime package");
  }
  return required.size;
}

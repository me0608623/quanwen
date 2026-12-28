import test from "node:test";
import assert from "node:assert/strict";
import { verifyRuntime } from "./audit-runtime.mjs";

const RUNTIME = ["foo", "@org/core"];
const INPUT_VALUES = ["foo", "@org/core", "tool", "bar", "1", "2"];

const makeManifest = () => ({
  dependencies: { foo: "1", "@org/core": "2" },
  devDependencies: { tool: "1" },
});

function expectRejection(run) {
  try {
    run();
  } catch (error) {
    assert.ok(error instanceof Error, "expected an Error instance");
    assert.equal(typeof error.message, "string");
    for (const part of INPUT_VALUES) {
      assert.ok(!error.message.includes(part), `error message must not reflect input: ${part}`);
    }
    return error;
  }
  return assert.fail("expected verifyRuntime to throw");
}

test("returns the declared runtime dependency count regardless of order", () => {
  assert.equal(verifyRuntime(makeManifest(), ["@org/core", "foo"]), 2);
  assert.equal(verifyRuntime(makeManifest(), ["foo", "@org/core"]), 2);
});

test("never compares versions", () => {
  const manifest = { dependencies: { foo: "^9.9.9", "@org/core": "" }, devDependencies: { tool: "1" } };
  assert.equal(verifyRuntime(manifest, RUNTIME), 2);
});

test("treats a package declared in both dependency maps as runtime", () => {
  const both = { ...makeManifest(), devDependencies: { foo: "9", tool: "1" } };
  assert.equal(verifyRuntime(both, RUNTIME), 2);
  expectRejection(() => verifyRuntime(both, ["@org/core"]));
});

test("devDependencies is optional and may be empty", () => {
  assert.equal(verifyRuntime({ dependencies: { foo: "1", "@org/core": "2" } }, RUNTIME), 2);
  assert.equal(
    verifyRuntime({ dependencies: { foo: "1", "@org/core": "2" }, devDependencies: {} }, RUNTIME),
    2,
  );
});

test("does not mutate its inputs", () => {
  const manifest = makeManifest();
  const installed = [...RUNTIME];
  assert.equal(verifyRuntime(manifest, installed), 2);
  assert.deepEqual(manifest, makeManifest());
  assert.deepEqual(installed, [...RUNTIME]);
});

test("throws for a missing declared runtime package", () => {
  expectRejection(() => verifyRuntime(makeManifest(), ["foo"]));
  expectRejection(() => verifyRuntime(makeManifest(), ["@org/core"]));
  expectRejection(() => verifyRuntime(makeManifest(), []));
});

test("throws for dev-only, undeclared, or otherwise extraneous packages", () => {
  expectRejection(() => verifyRuntime(makeManifest(), [...RUNTIME, "tool"]));
  expectRejection(() => verifyRuntime(makeManifest(), [...RUNTIME, "bar"]));
  expectRejection(() => verifyRuntime(makeManifest(), ["tool", "bar"]));
});

test("throws for duplicate installed packages", () => {
  expectRejection(() => verifyRuntime(makeManifest(), ["foo", "foo", "@org/core"]));
  expectRejection(() => verifyRuntime(makeManifest(), ["foo", "@org/core", "@org/core", "foo"]));
});

test("throws for sparse installed arrays", () => {
  expectRejection(() => verifyRuntime(makeManifest(), ["@org/core", , "foo"]));
  expectRejection(() => verifyRuntime(makeManifest(), [, "foo", "@org/core"]));
  expectRejection(() => verifyRuntime(makeManifest(), new Array(2)));
});

test("throws for null and non-string installed entries", () => {
  expectRejection(() => verifyRuntime(makeManifest(), ["foo", null, "@org/core"]));
  expectRejection(() => verifyRuntime(makeManifest(), ["foo", undefined, "@org/core"]));
  expectRejection(() => verifyRuntime(makeManifest(), ["foo", 2, "@org/core"]));
  expectRejection(() => verifyRuntime(makeManifest(), ["foo", ["@org/core"]]));
  expectRejection(() => verifyRuntime(makeManifest(), ["foo", { name: "@org/core" }]));
});

test("throws when installed is not an array", () => {
  expectRejection(() => verifyRuntime(makeManifest(), null));
  expectRejection(() => verifyRuntime(makeManifest(), undefined));
  expectRejection(() => verifyRuntime(makeManifest(), "foo"));
  expectRejection(() => verifyRuntime(makeManifest(), new Set(RUNTIME)));
});

test("throws for missing, empty, or inherited dependencies", () => {
  expectRejection(() => verifyRuntime({}, RUNTIME));
  expectRejection(() => verifyRuntime({ devDependencies: { tool: "1" } }, RUNTIME));
  expectRejection(() => verifyRuntime({ dependencies: {} }, RUNTIME));
  expectRejection(() => verifyRuntime({ dependencies: null }, RUNTIME));
  expectRejection(() => verifyRuntime({ dependencies: [] }, RUNTIME));
  expectRejection(() => verifyRuntime({ dependencies: "foo" }, RUNTIME));
  expectRejection(() =>
    verifyRuntime(Object.create({ dependencies: { foo: "1", "@org/core": "2" } }), RUNTIME),
  );
});

test("throws for malformed devDependencies", () => {
  expectRejection(() => verifyRuntime({ ...makeManifest(), devDependencies: null }, RUNTIME));
  expectRejection(() => verifyRuntime({ ...makeManifest(), devDependencies: [] }, RUNTIME));
  expectRejection(() => verifyRuntime({ ...makeManifest(), devDependencies: "tool" }, RUNTIME));
  expectRejection(() => verifyRuntime({ ...makeManifest(), devDependencies: 7 }, RUNTIME));
});

test("throws for a non-record manifest", () => {
  expectRejection(() => verifyRuntime(null, RUNTIME));
  expectRejection(() => verifyRuntime(undefined, RUNTIME));
  expectRejection(() => verifyRuntime([], RUNTIME));
  expectRejection(() => verifyRuntime("manifest", RUNTIME));
  expectRejection(() => verifyRuntime(() => {}, RUNTIME));
});

test("accepts a declared optional package only in addition to all required dependencies", () => {
  const manifest = { ...makeManifest(), optionalDependencies: { cache: "1" } };
  assert.equal(verifyRuntime(manifest, RUNTIME), 2);
  assert.equal(verifyRuntime(manifest, [...RUNTIME, "cache"]), 2);
  expectRejection(() => verifyRuntime(manifest, ["foo", "cache"]));
  expectRejection(() => verifyRuntime(manifest, [...RUNTIME, "cache", "tool"]));
  expectRejection(() => verifyRuntime(manifest, [...RUNTIME, "cache", "cache"]));
});

test("rejects malformed or inherited optional dependency declarations", () => {
  for (const optionalDependencies of [null, "cache", [], Object.create({ cache: "1" })]) {
    expectRejection(() => verifyRuntime({ ...makeManifest(), optionalDependencies }, [...RUNTIME, "cache"]));
  }
  const inherited = Object.assign(Object.create({ optionalDependencies: { cache: "1" } }), makeManifest());
  expectRejection(() => verifyRuntime(inherited, [...RUNTIME, "cache"]));
});

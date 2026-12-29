import assert from "node:assert/strict";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";
import { collectTestFiles } from "./run-tests.mjs";

test("collectTestFiles discovers test files in nested directories", () => {
  const root = resolve(tmpdir(), `run-tests-fixture-${Date.now()}`);
  try {
    mkdirSync(join(root, "ci", "checks"), { recursive: true });
    mkdirSync(join(root, "bench"), { recursive: true });
    writeFileSync(join(root, "a.test.mjs"), "");
    writeFileSync(join(root, "ci", "checks", "b.test.mjs"), "");
    writeFileSync(join(root, "bench", "c.test.mjs"), "");
    writeFileSync(join(root, "not-a-test.mjs"), "");
    writeFileSync(join(root, "ci", "helper.mjs"), "");

    const found = collectTestFiles(root).sort();
    assert.equal(found.length, 3);
    assert.ok(found.some((f) => f.endsWith("a.test.mjs")));
    assert.ok(found.some((f) => f.endsWith(join("ci", "checks", "b.test.mjs"))));
    assert.ok(found.some((f) => f.endsWith(join("bench", "c.test.mjs"))));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("collectTestFiles returns empty array for directory with no tests", () => {
  const root = resolve(tmpdir(), `run-tests-empty-${Date.now()}`);
  try {
    mkdirSync(join(root, "sub"), { recursive: true });
    writeFileSync(join(root, "sub", "helper.mjs"), "");
    const found = collectTestFiles(root);
    assert.equal(found.length, 0);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("collectTestFiles ignores .test.mjs.something and other extensions", () => {
  const root = resolve(tmpdir(), `run-tests-ext-${Date.now()}`);
  try {
    mkdirSync(root, { recursive: true });
    writeFileSync(join(root, "foo.test.mjs.bak"), "");
    writeFileSync(join(root, "bar.test.ts"), "");
    writeFileSync(join(root, "baz.test.mjs"), "");
    const found = collectTestFiles(root);
    assert.equal(found.length, 1);
    assert.ok(found[0].endsWith("baz.test.mjs"));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

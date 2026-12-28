import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { resolve } from "node:path";
import test from "node:test";

const root = resolve(import.meta.dirname, "..");
const script = resolve(root, "scripts/inspect-content-migration.mjs");

function runCli(...args) {
  return spawnSync(process.execPath, ["--import", "tsx", script, ...args], {
    cwd: root,
    encoding: "utf8",
    timeout: 30_000,
    env: {
      ...process.env,
      DATABASE_URL: "postgresql://postgres:postgres@127.0.0.1:5432/unused",
    },
  });
}

test("content migration CLI documents dry-run as the only mode", () => {
  const result = runCli("--help");
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Dry-run is the default and only mode/);
  assert.match(result.stdout, /never authorizes writes/);
  assert.match(result.stdout, /storage paths are not printed/);
});

test("content migration CLI refuses write modes before reading the database", () => {
  for (const argument of ["--apply", "--write", "--dry-run=false"]) {
    const result = runCli(argument);
    assert.equal(result.status, 1, argument);
    assert.equal(result.stdout, "", argument);
    assert.match(result.stderr, /Only the default read-only dry-run mode is available/);
    assert.doesNotMatch(result.stderr, /postgresql:\/\//);
  }
});

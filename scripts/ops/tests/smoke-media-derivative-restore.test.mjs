import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import test from "node:test";

const root = resolve(import.meta.dirname, "../../..");
const script = resolve(import.meta.dirname, "smoke-media-derivative-restore.mjs");

function runScript(env) {
  return spawnSync(process.execPath, ["--import", "tsx", script], {
    cwd: root,
    encoding: "utf8",
    timeout: 30_000,
    env: { ...process.env, ...env },
  });
}

test("media derivative restore smoke resolves imports before its disposable guard", () => {
  const result = runScript({ MEDIA_DERIVATIVE_RESTORE_DISPOSABLE: "false" });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /requires an explicitly disposable environment/);
  assert.doesNotMatch(result.stderr, /ERR_MODULE_NOT_FOUND/);
});

test("media derivative restore smoke refuses to start when attestations are missing", () => {
  const result = runScript({ MEDIA_DERIVATIVE_RESTORE_DISPOSABLE: "true" });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /attestations are required/);
  assert.doesNotMatch(result.stderr, /ERR_MODULE_NOT_FOUND/);
});

test("media derivative restore smoke refuses non-absolute storage directories", () => {
  const result = runScript({
    MEDIA_DERIVATIVE_RESTORE_DISPOSABLE: "true",
    SOURCE_DATABASE_URL: "postgresql://localhost/source",
    RESTORE_DATABASE_URL: "postgresql://localhost/restore",
    SOURCE_MEDIA_STORAGE_DIR: "relative/source",
    RESTORE_MEDIA_STORAGE_DIR: "/tmp/restore",
    SOURCE_DATABASE_CONFIRMATION: "source",
    RESTORE_DATABASE_CONFIRMATION: "restore",
  });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /must be absolute/);
  assert.doesNotMatch(result.stderr, /ERR_MODULE_NOT_FOUND/);
});

test("restore smoke guard verifies database identity before any destructive operation", () => {
  const smoke = readFileSync(script, "utf8");
  assert.match(smoke, /SELECT current_database\(\) AS name/);
  assert.match(smoke, /confirmDatabase/);
  assert.match(smoke, /assertTargetEmpty/);
  const restoreIndex = smoke.indexOf("pg_restore");
  const confirmIndex = smoke.indexOf("assertTargetEmpty");
  assert.ok(confirmIndex < restoreIndex, "Target emptiness must be verified before pg_restore --clean");
});

test("restore smoke guard resolves real storage paths and refuses nested volumes", () => {
  const smoke = readFileSync(script, "utf8");
  assert.match(smoke, /realpath/);
  assert.match(smoke, /isNestedPath/);
  assert.match(smoke, /mkdtemp/);
  const restoreIndex = smoke.indexOf("pg_restore");
  const realpathIndex = smoke.indexOf("realpath");
  assert.ok(realpathIndex < restoreIndex, "Real path resolution must happen before pg_restore");
});

test("restore smoke uses isolated mkdtemp subdirectories instead of writing directly to shared parents", () => {
  const smoke = readFileSync(script, "utf8");
  assert.match(smoke, /mkdtemp\(join\(resolvedSourceParent, "case-"\)\)/);
  assert.match(smoke, /mkdtemp\(join\(resolvedRestoreParent, "case-"\)\)/);
});

test("restore smoke cleans up only the isolated case directories it created", () => {
  const smoke = readFileSync(script, "utf8");
  assert.match(smoke, /rm\(sourceRoot, \{ recursive: true, force: true \}\)/);
  assert.match(smoke, /rm\(restoreRoot, \{ recursive: true, force: true \}\)/);
  assert.doesNotMatch(smoke, /rm\(sourceParent/);
  assert.doesNotMatch(smoke, /rm\(restoreParent/);
});

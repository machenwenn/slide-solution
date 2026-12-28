import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { resolve } from "node:path";
import test from "node:test";

const root = resolve(import.meta.dirname, "..");
const script = resolve(root, "scripts/migrate-content.mjs");
const smokeScript = resolve(root, "scripts/smoke-content-migration.mjs");

function runCli(args, applyEnabled = false) {
  return spawnSync(process.execPath, ["--import", "tsx", script, ...args], {
    cwd: root,
    encoding: "utf8",
    timeout: 30_000,
    env: {
      ...process.env,
      CONTENT_MIGRATION_APPLY_ENABLED: applyEnabled ? "true" : "false",
      DATABASE_URL: "postgresql://postgres:postgres@127.0.0.1:5432/unused",
    },
  });
}

test("content migration smoke resolves monorepo imports before its disposable guard", () => {
  const result = spawnSync(process.execPath, ["--import", "tsx", smokeScript], {
    cwd: root,
    encoding: "utf8",
    timeout: 30_000,
    env: { ...process.env, CONTENT_MIGRATION_DISPOSABLE: "false" },
  });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /requires an explicitly disposable database/);
  assert.doesNotMatch(result.stderr, /ERR_MODULE_NOT_FOUND/);
});

test("content migration writer defaults to read-only and documents apply safeguards", () => {
  const result = runCli(["--help"]);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /defaults to a read-only inventory/);
  assert.match(result.stdout, /CONTENT_MIGRATION_APPLY_ENABLED=true/);
  assert.match(result.stdout, /verified restorable backup attestation/);
  assert.match(result.stdout, /3 deferred for retry/);
});

test("content migration writer refuses apply without explicit enablement", () => {
  const result = runCli(["--apply"]);
  assert.equal(result.status, 1);
  assert.equal(result.stdout, "");
  assert.match(result.stderr, /safety attestations were refused/);
  assert.doesNotMatch(result.stderr, /postgresql:\/\//);
});

test("content migration writer requires both apply attestations", () => {
  const result = runCli(["--apply", "--backup-id", "synthetic-backup"], true);
  assert.equal(result.status, 1);
  assert.equal(result.stdout, "");
  assert.match(result.stderr, /safety attestations were refused/);
});

test("content migration writer refuses conflicting modes and invalid batch bounds", () => {
  for (const args of [
    ["--apply", "--dry-run"],
    ["--apply", "--backup-id", "synthetic-backup", "--database-confirmation", "unused", "--batch-size", "0"],
    ["--apply", "--backup-id", "synthetic-backup", "--database-confirmation", "unused", "--max-batches", "1001"],
  ]) {
    const result = runCli(args, true);
    assert.equal(result.status, 1, args.join(" "));
    assert.equal(result.stdout, "", args.join(" "));
    assert.doesNotMatch(result.stderr, /postgresql:\/\//);
  }
});

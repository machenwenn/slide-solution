import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { resolve } from "node:path";
import test from "node:test";

const root = resolve(import.meta.dirname, "..");
const script = resolve(root, "scripts/migrate-content.mjs");
const smokeScripts = [
  ["writer", resolve(root, "scripts/smoke-content-migration.mjs"), "CONTENT_MIGRATION_DISPOSABLE"],
  ["concurrency", resolve(root, "scripts/smoke-content-migration-concurrency.mjs"), "CONTENT_MIGRATION_DISPOSABLE"],
  ["restore", resolve(root, "scripts/smoke-content-migration-restore.mjs"), "CONTENT_MIGRATION_RESTORE_DISPOSABLE"],
];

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

for (const [name, smokeScript, guard] of smokeScripts) {
  test(`content migration ${name} smoke resolves imports before its disposable guard`, () => {
    const result = spawnSync(process.execPath, ["--import", "tsx", smokeScript], {
      cwd: root,
      encoding: "utf8",
      timeout: 30_000,
      env: { ...process.env, [guard]: "false" },
    });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /requires an explicitly disposable database/);
    assert.doesNotMatch(result.stderr, /ERR_MODULE_NOT_FOUND/);
  });
}

test("content migration fixtures preserve prefixed IDs and ready readings", () => {
  const source = [
    'import assert from "node:assert/strict";',
    'import { mediaV1, mediaV2, titleV1, titleV2 } from "./scripts/content-migration-fixtures.mjs";',
    'import { readContentSlide } from "./packages/shared/src/index.ts";',
    'const media = mediaV1("media-test", "media-1");',
    'const image = Object.values(media.graphic.elements).find((element) => element.role === "image");',
    'assert.equal(image.id, "media-test-image");',
    'assert.equal(image.assetId, "media-1");',
    'assert.equal(readContentSlide({ slideId: "media", data: media, imageId: "media-1" }).status, "ready");',
    'const shared = mediaV2("shared-test", "media-1");',
    'const sharedImage = Object.values(shared.graphic.elements).find((element) => element.role === "image");',
    'assert.equal(sharedImage.id, "shared-test-image");',
    'assert.equal(sharedImage.assetId, "media-1");',
    'const sharedReading = readContentSlide({ slideId: "shared", data: shared, imageId: null });',
    'assert.equal(sharedReading.status, "ready");',
    'assert.equal(sharedReading.source, "v2");',
    'assert.equal(readContentSlide({ slideId: "v1", data: titleV1("title-test"), imageId: null }).status, "ready");',
    'assert.equal(readContentSlide({ slideId: "v2", data: titleV2("current-test"), imageId: null }).status, "ready");',
  ].join("\n");
  const result = spawnSync(process.execPath, ["--import", "tsx", "--input-type=module", "--eval", source], {
    cwd: root,
    encoding: "utf8",
    timeout: 30_000,
  });
  assert.equal(result.status, 0, result.stderr || result.stdout);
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

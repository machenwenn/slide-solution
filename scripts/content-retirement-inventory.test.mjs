import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { resolve } from "node:path";
import test from "node:test";
import { buildContentRetirementInventory } from "./content-retirement-inventory.mjs";

const root = resolve(import.meta.dirname, "..");
const cli = resolve(root, "scripts/inspect-content-retirement.mjs");

function marker(report, name) {
  const result = report.markers.find((candidate) => candidate.name === name);
  assert.ok(result, `Missing marker ${name}`);
  return result;
}

function runCli(args) {
  return spawnSync(process.execPath, [cli, ...args], {
    cwd: root,
    encoding: "utf8",
    timeout: 30_000,
  });
}

test("retirement inventory detects reintroduced active markers without exposing source text", () => {
  const report = buildContentRetirementInventory({
    "apps/web/src/components/slides/content-editor.tsx": "data-convert-graphic Private source text",
    "packages/shared/src/slides/content.ts": "convertLegacyContentToGraphic",
    "apps/web/src/lib/deck-draft-store.ts": "graphicConversionUndo PresentationDocumentV1",
    "apps/web/src/server/graphic-writes.ts": "graphicConversionUndo",
    "packages/shared/src/slides/content-reading.ts": "readContentSlide convertGraphicV1ToV2",
    "apps/web/src/lib/document-v1-adapter.ts": "PresentationDocumentV1 structuralContentSource",
  });
  assert.equal(report.mode, "dry-run");
  assert.equal(report.writeAuthorized, false);
  assert.equal(report.decision, undefined);
  assert.equal(marker(report, "classicConversion").occurrences, 1);
  assert.equal(marker(report, "classicConversion").category, "active-editor");
  assert.equal(marker(report, "conversionUndo").occurrences, 2);
  assert.equal(marker(report, "conversionControls").occurrences, 1);
  assert.equal(marker(report, "presentationEnvelope").category, "separate-contract");
  assert.equal(marker(report, "structuralRestore").category, "historical-restore");
  const serialized = JSON.stringify(report);
  assert.equal(serialized.includes("Private source text"), false);
  assert.equal(serialized.includes("pattern"), false);
  assert.equal(serialized.includes("source"), false);
});

test("repository inventory proves active conversion is retired and historical readers remain", () => {
  const result = runCli(["--dry-run"]);
  assert.equal(result.status, 0, result.stderr);
  const report = JSON.parse(result.stdout);
  assert.equal(report.mode, "dry-run");
  assert.equal(report.writeAuthorized, false);
  assert.equal(marker(report, "classicConversion").occurrences, 0);
  assert.equal(marker(report, "conversionUndo").occurrences, 0);
  assert.equal(marker(report, "conversionControls").occurrences, 0);
  const readingFiles = marker(report, "historicalReading").files.map((file) => file.path);
  assert.ok(readingFiles.includes("packages/shared/src/slides/content-reading.ts"));
  assert.ok(readingFiles.includes("apps/web/src/server/content-migration-writer.ts"));
  const normalizationFiles = marker(report, "graphicNormalization").files.map((file) => file.path);
  assert.ok(normalizationFiles.includes("packages/shared/src/content-graphic/conversion.ts"));
  assert.ok(normalizationFiles.includes("packages/shared/src/slides/content-reading.ts"));
  const restoreFiles = marker(report, "structuralRestore").files.map((file) => file.path);
  assert.ok(restoreFiles.includes("apps/web/src/lib/content-draft.ts"));
  const envelopeFiles = marker(report, "presentationEnvelope").files.map((file) => file.path);
  assert.ok(envelopeFiles.includes("apps/web/src/lib/document-v1-adapter.ts"));
  assert.ok(envelopeFiles.includes("packages/shared/src/document-v1.ts"));
});

test("retirement inventory refuses write modes before reading sources", () => {
  for (const argument of ["--apply", "--write"]) {
    const result = runCli([argument]);
    assert.equal(result.status, 1);
    assert.equal(result.stdout, "");
    assert.match(result.stderr, /Only the default read-only dry-run mode is available/);
  }
});

test("retirement inventory help states that it never authorizes retirement", () => {
  const result = runCli(["--help"]);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Dry-run is the default and only mode/);
  assert.match(result.stdout, /never authorizes code retirement/);
});

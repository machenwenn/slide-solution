import assert from "node:assert/strict";
import test from "node:test";
import { expectedBlobNames, parseJsonLines, selectBlobArtifacts, selectBlobEntry } from "./download-e2e-blobs.mjs";

test("parses one JSON artifact per line across paginated output", () => {
  assert.deepEqual(parseJsonLines('{"id":1}\n\n{"id":2}\r\n'), [{ id: 1 }, { id: 2 }]);
  assert.throws(() => parseJsonLines('{"id":1}\nnot-json'), /JSON/);
});

test("selects exactly one active artifact per shard in shard order", () => {
  const artifacts = [
    { id: 3, name: "playwright-blob-3", expired: false },
    { id: 1, name: "playwright-blob-1", expired: false },
    { id: 2, name: "playwright-blob-2", expired: false },
    { id: 4, name: "player-bundle-report", expired: false },
  ];
  assert.deepEqual(expectedBlobNames(3), ["playwright-blob-1", "playwright-blob-2", "playwright-blob-3"]);
  assert.deepEqual(selectBlobArtifacts(artifacts, 3).map((artifact) => artifact.id), [1, 2, 3]);
});

test("extracts one root blob and rejects ambiguous artifact content", () => {
  assert.equal(selectBlobEntry(["report-1.zip"]), "report-1.zip");
  assert.equal(selectBlobEntry(["report.zip", "metadata.txt"]), "report.zip");
  assert.throws(() => selectBlobEntry(["nested/report-1.zip"]), /found 0/);
  assert.throws(() => selectBlobEntry(["report-1.zip", "report-2.zip"]), /found 2/);
  assert.throws(() => selectBlobEntry([]), /found 0/);
});

test("rejects missing, expired and duplicate shard artifacts", () => {
  assert.throws(() => selectBlobArtifacts([], 3), /exactly one active playwright-blob-1/);
  assert.throws(() => selectBlobArtifacts([
    { id: 1, name: "playwright-blob-1", expired: true },
  ], 1), /found 0/);
  assert.throws(() => selectBlobArtifacts([
    { id: 1, name: "playwright-blob-1", expired: false },
    { id: 2, name: "playwright-blob-1", expired: false },
  ], 1), /found 2/);
});

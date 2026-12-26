import assert from "node:assert/strict";
import test from "node:test";
import { compareTestIds, testIdsFromReport } from "./verify-e2e-shards.mjs";

function report(ids) {
  return {
    suites: [{
      file: "e2e/example.spec.ts",
      specs: ids.map(({ id, project }) => ({
        id,
        title: id,
        tests: [{ projectId: project, projectName: project }],
      })),
      suites: [],
    }],
  };
}

test("reads stable spec and project identifiers from nested suites", () => {
  const value = report([{ id: "spec-a", project: "chromium" }]);
  value.suites[0].suites.push(report([{ id: "spec-b", project: "android" }]).suites[0]);
  assert.deepEqual(testIdsFromReport(value), ["spec-a:chromium", "spec-b:android"]);
});

test("accepts an exact union with no omission or duplication", () => {
  const full = report([
    { id: "a", project: "chromium" },
    { id: "b", project: "chromium" },
    { id: "a", project: "android" },
  ]);
  const shards = [
    report([{ id: "a", project: "chromium" }]),
    report([{ id: "b", project: "chromium" }, { id: "a", project: "android" }]),
  ];
  assert.deepEqual(compareTestIds(full, shards), { total: 3, shards: [1, 2] });
});

test("rejects missing, unexpected and duplicate tests", () => {
  const full = report([{ id: "a", project: "chromium" }, { id: "b", project: "chromium" }]);
  assert.throws(() => compareTestIds(full, [report([{ id: "a", project: "chromium" }])]), /missing/);
  assert.throws(() => compareTestIds(full, [
    report([{ id: "a", project: "chromium" }, { id: "b", project: "chromium" }]),
    report([{ id: "a", project: "chromium" }]),
  ]), /duplicates/);
  assert.throws(() => compareTestIds(full, [
    report([{ id: "a", project: "chromium" }, { id: "b", project: "chromium" }, { id: "x", project: "chromium" }]),
  ]), /unexpected/);
});

import assert from "node:assert/strict";
import test from "node:test";
import { formatSummary, hasBlockingResult, summarizeReport } from "./playwright-summary.mjs";

function spec(title, ok, tests) {
  return { title, ok, file: "e2e/example.spec.ts", tests };
}

test("counts final test status once after retries and preserves failures", () => {
  const report = {
    suites: [{
      specs: [
        spec("passes after retry", true, [{
          projectName: "chromium",
          status: "passed",
          results: [{ error: { message: "first attempt" } }, {}],
        }]),
        spec("fails", false, [{
          projectName: "chromium",
          status: "failed",
          results: [{ error: { message: "expected visible\nstack trace" } }],
        }]),
        spec("skipped", true, [{ projectName: "android", status: "skipped", results: [] }]),
      ],
      suites: [],
    }],
  };
  const summary = summarizeReport(report);
  assert.deepEqual(
    { total: summary.total, passed: summary.passed, failed: summary.failed, skipped: summary.skipped },
    { total: 3, passed: 1, failed: 1, skipped: 1 },
  );
  assert.equal(summary.failures.length, 1);
  assert.equal(summary.failures[0].error, "expected visible");
  const markdown = formatSummary(summary);
  assert.match(markdown, /\| 3 \| 1 \| 1 \| 1 \|/);
  assert.match(markdown, /fails/);
  assert.doesNotMatch(markdown, /passes after retry/);
  assert.match(markdown, /counted once after retries/);
  assert.equal(hasBlockingResult(summary), true);
});

test("blocks an empty report but accepts a passing report", () => {
  assert.equal(hasBlockingResult(summarizeReport({ suites: [] })), true);
  assert.equal(hasBlockingResult(summarizeReport({
    suites: [{ specs: [spec("passes", true, [{ projectName: "chromium", status: "passed", results: [] }])] }],
  })), false);
});

test("accepts an expected failure as a passed test", () => {
  const summary = summarizeReport({
    suites: [{ specs: [spec("expected failure", true, [{ projectName: "chromium", status: "failed", results: [] }])] }],
  });
  assert.equal(summary.passed, 1);
  assert.equal(summary.failed, 0);
});

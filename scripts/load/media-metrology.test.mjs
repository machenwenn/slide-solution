import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { percentile, stats, summarizePassResults } from "./media-metrology.mjs";

describe("percentile", () => {
  it("returns 0 for an empty sample", () => {
    assert.equal(percentile([], 95), 0);
  });

  it("computes p50 and p95 over sorted values", () => {
    const sorted = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
    assert.equal(percentile(sorted, 50), 5);
    assert.equal(percentile(sorted, 95), 10);
    assert.equal(percentile(sorted, 0), 1);
  });

  it("clamps to the sample bounds", () => {
    assert.equal(percentile([42], 50), 42);
    assert.equal(percentile([42], 99), 42);
  });
});

describe("stats", () => {
  it("reports n, p50, p95 and max", () => {
    const s = stats([10, 20, 30, 40, 50]);
    assert.equal(s.n, 5);
    assert.equal(s.p50, 30);
    assert.equal(s.p95, 50);
    assert.equal(s.max, 50);
  });

  it("handles an empty sample", () => {
    const s = stats([]);
    assert.equal(s.n, 0);
    assert.equal(s.p50, 0);
    assert.equal(s.p95, 0);
    assert.equal(s.max, 0);
  });

  it("does not mutate the input array", () => {
    const input = [3, 1, 2];
    stats(input);
    assert.deepEqual(input, [3, 1, 2]);
  });
});

describe("summarizePassResults", () => {
  const okGet = (bytes = 100) => ({
    method: "GET",
    status: 200,
    error: null,
    bytes,
    headerMs: 5,
    totalMs: 20,
  });
  const okHead = () => ({
    method: "HEAD",
    status: 200,
    error: null,
    bytes: 0,
    headerMs: 3,
    totalMs: 3,
  });

  it("passes when every player receives every image", () => {
    const results = [
      [okHead(), okGet()],
      [okHead(), okGet()],
    ];
    const summary = summarizePassResults(results, 2, 1);
    assert.deepEqual(summary.failures, []);
    assert.equal(summary.playersReady, 2);
    assert.equal(summary.imagesOk, 2);
    assert.equal(summary.imagesExpected, 2);
    assert.equal(summary.playersWithAll, 2);
    assert.equal(summary.totalBytes, 200);
  });

  it("fails when a player is missing", () => {
    const results = [[okGet()]];
    const summary = summarizePassResults(results, 2, 1);
    assert.ok(summary.failures.some((f) => f.includes("1/2 players")));
  });

  it("fails when an image read returns 429", () => {
    const results = [[
      { method: "GET", status: 429, error: null, bytes: 0, headerMs: 2, totalMs: 2 },
    ]];
    const summary = summarizePassResults(results, 1, 1);
    assert.ok(summary.failures.some((f) => f.includes("429")));
    assert.ok(summary.failures.some((f) => f.includes("non-empty 200")));
  });

  it("fails when an image read returns a non-200 status", () => {
    const results = [[
      { method: "GET", status: 500, error: null, bytes: 0, headerMs: 2, totalMs: 2 },
    ]];
    const summary = summarizePassResults(results, 1, 1);
    assert.ok(summary.failures.some((f) => f.includes("non-200")));
  });

  it("fails when a request has a network error", () => {
    const results = [[
      { method: "GET", status: 0, error: "ECONNREFUSED", bytes: 0, headerMs: null, totalMs: 1 },
    ]];
    const summary = summarizePassResults(results, 1, 1);
    assert.ok(summary.failures.some((f) => f.includes("network errors")));
  });

  it("fails when a 200 response has an empty body", () => {
    const results = [[okGet(0)]];
    const summary = summarizePassResults(results, 1, 1);
    assert.ok(summary.failures.some((f) => f.includes("non-empty 200")));
  });

  it("counts players who saw every image across multiple images", () => {
    const results = [
      [okGet(), okGet(), okGet()],
      [okGet(), okGet(0), okGet()],
      [okGet(), okGet(), okGet()],
    ];
    const summary = summarizePassResults(results, 3, 3);
    assert.equal(summary.playersWithAll, 2);
    assert.equal(summary.imagesOk, 8);
    assert.equal(summary.imagesExpected, 9);
    assert.ok(summary.failures.length > 0);
  });

  it("separates HEAD and GET latency statistics", () => {
    const results = [[
      { method: "HEAD", status: 200, error: null, bytes: 0, headerMs: 4, totalMs: 4 },
      { method: "GET", status: 200, error: null, bytes: 50, headerMs: 8, totalMs: 30 },
    ]];
    const summary = summarizePassResults(results, 1, 1);
    assert.equal(summary.headHeaders.n, 1);
    assert.equal(summary.headHeaders.p50, 4);
    assert.equal(summary.getHeaders.n, 1);
    assert.equal(summary.getHeaders.p50, 8);
    assert.equal(summary.getTotal.p50, 30);
  });
});

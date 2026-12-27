import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { compareGraphicCompositionReports } from "./graphic-composition-comparison.mjs";

function summary(p95, count = 30) {
  return { count, errors: 0, p50: p95, p95, max: p95 };
}

function report(p95) {
  return {
    label: "test",
    environment: {
      sha: "build", platform: "linux", node: "node", pnpm: "pnpm", browser: "chromium",
      cpu: "cpu", cores: 1, memoryBytes: 1,
      viewport: { width: 100, height: 100, deviceScaleFactor: 1 },
      rendering: "production", power: "unknown", cache: "warm", input: "mouse", harnessSha: "harness",
    },
    protocol: { repetitions: 30, warmups: 3 },
    scenarios: [{
      scenario: "limit",
      fixture: { objects: 32, images: 8, bytes: 1000 },
      cold: { initialStableMs: summary(p95, 1) },
      loads: { initialStableMs: summary(p95) },
      actions: { selectionMs: summary(p95) },
      frameDrag: { intervals: summary(16) },
      memory: { heapBytes: summary(1000) },
      errors: [],
      network: { mediaRateLimited: 0, mediaFailures: [], mediaRequestsTotal: 10 },
    }],
  };
}

describe("graphic composition comparison", () => {
  it("flags a p95 regression only above both thresholds", () => {
    const result = compareGraphicCompositionReports(report(100), report(116));
    const paths = result.investigations.map((entry) => entry.path);
    assert.ok(paths.includes("loads.initialStableMs"));
    assert.ok(paths.includes("actions.selectionMs"));
    assert.equal(compareGraphicCompositionReports(report(100), report(115)).investigations.length, 0);
    assert.equal(compareGraphicCompositionReports(report(100), report(105.5)).investigations.length, 0);
  });

  it("marks cold loads and frames as non-independent samples", () => {
    const result = compareGraphicCompositionReports(report(100), report(116));
    const metrics = result.scenarios[0].metrics;
    assert.equal(metrics.find((entry) => entry.path === "cold.initialStableMs").independentSamples, false);
    assert.equal(metrics.find((entry) => entry.path === "loads.initialStableMs").independentSamples, true);
    assert.equal(metrics.find((entry) => entry.path === "frameDrag.intervals").independentSamples, false);
  });

  it("rejects incompatible environments, protocols, and fixtures", () => {
    const changedEnvironment = report(100);
    changedEnvironment.environment.cores = 2;
    assert.throws(() => compareGraphicCompositionReports(report(100), changedEnvironment), /environment field cores/);
    const changedProtocol = report(100);
    changedProtocol.protocol.warmups = 2;
    assert.throws(() => compareGraphicCompositionReports(report(100), changedProtocol), /protocol/);
    const changedFixture = report(100);
    changedFixture.scenarios[0].fixture.bytes = 1001;
    assert.throws(() => compareGraphicCompositionReports(report(100), changedFixture), /Fixture bytes/);
  });
});

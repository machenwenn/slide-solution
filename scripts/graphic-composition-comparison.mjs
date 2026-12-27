import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

const environmentKeys = [
  "platform", "node", "pnpm", "browser", "cpu", "cores", "memoryBytes",
  "viewport", "rendering", "power", "cache", "input", "harnessSha",
];

function summaryDelta(base, candidate) {
  const delta = {};
  for (const key of ["p50", "p95", "max"]) {
    const before = base[key];
    const after = candidate[key];
    delta[key] = before === null || after === null ? null : after - before;
    delta[`${key}Percent`] = before === null || after === null || before === 0 ? null : (after - before) / before * 100;
  }
  return delta;
}

function compareSummary(base, candidate, path) {
  if (!base || !candidate || base.count === 0 || candidate.count === 0) return null;
  const delta = summaryDelta(base, candidate);
  const timed = path.endsWith("Ms") || path.endsWith("intervals");
  const investigation = timed && delta.p95 > 5 && delta.p95Percent > 15
    ? "p95 regression exceeds both 15% and 5 ms"
    : null;
  return {
    path,
    base,
    candidate,
    delta,
    investigation,
    independentSamples: !path.startsWith("cold.") && !path.startsWith("frameDrag."),
  };
}

function isSummary(value) {
  return value && typeof value === "object" && Object.hasOwn(value, "p95") && Object.hasOwn(value, "count");
}

function collectSummaries(base, candidate, path, output) {
  if (isSummary(base) || isSummary(candidate)) {
    const comparison = compareSummary(base, candidate, path);
    if (comparison) output.push(comparison);
    return;
  }
  if (!base || !candidate || typeof base !== "object" || typeof candidate !== "object") return;
  for (const key of new Set([...Object.keys(base), ...Object.keys(candidate)])) {
    collectSummaries(base[key], candidate[key], path ? `${path}.${key}` : key, output);
  }
}

function indexScenarios(report) {
  const indexed = new Map();
  for (const scenario of report.scenarios) {
    if (indexed.has(scenario.scenario)) throw new Error(`Duplicate scenario ${scenario.scenario}`);
    indexed.set(scenario.scenario, scenario);
  }
  return indexed;
}

export function compareGraphicCompositionReports(base, candidate) {
  for (const key of environmentKeys) {
    if (JSON.stringify(base.environment[key]) !== JSON.stringify(candidate.environment[key])) {
      throw new Error(`Incompatible benchmark environment field ${key}`);
    }
  }
  if (JSON.stringify(base.protocol) !== JSON.stringify(candidate.protocol)) {
    throw new Error("Incompatible benchmark protocol");
  }
  const baseScenarios = indexScenarios(base);
  const candidateScenarios = indexScenarios(candidate);
  if (JSON.stringify([...baseScenarios.keys()].sort()) !== JSON.stringify([...candidateScenarios.keys()].sort())) {
    throw new Error("Benchmark scenario sets differ");
  }
  const scenarios = [];
  const investigations = [];
  for (const [name, before] of baseScenarios) {
    const after = candidateScenarios.get(name);
    for (const key of ["objects", "images", "bytes"]) {
      if (before.fixture[key] !== after.fixture[key]) throw new Error(`Fixture ${key} differs for ${name}`);
    }
    const metrics = [];
    for (const root of ["cold", "loads", "actions", "frameDrag", "memory"]) {
      collectSummaries(before[root], after[root], root, metrics);
    }
    for (const metric of metrics) {
      if (metric.investigation) investigations.push({ scenario: name, ...metric });
    }
    scenarios.push({
      scenario: name,
      fixture: before.fixture,
      metrics,
      errors: {
        base: before.errors.length,
        candidate: after.errors.length,
        baseMediaRateLimited: before.network.mediaRateLimited,
        candidateMediaRateLimited: after.network.mediaRateLimited,
        baseMediaFailures: before.network.mediaFailures.length,
        candidateMediaFailures: after.network.mediaFailures.length,
      },
      network: { base: before.network, candidate: after.network },
    });
  }
  return {
    schemaVersion: 1,
    base: { sha: base.environment.sha, label: base.label },
    candidate: { sha: candidate.environment.sha, label: candidate.label },
    scenarios,
    investigations,
  };
}

async function main() {
  const { values } = parseArgs({
    options: {
      base: { type: "string" },
      candidate: { type: "string" },
      output: { type: "string" },
    },
  });
  if (!values.base || !values.candidate || !values.output) throw new Error("--base, --candidate and --output are required");
  const [base, candidate] = await Promise.all([
    readFile(resolve(values.base), "utf8").then(JSON.parse),
    readFile(resolve(values.candidate), "utf8").then(JSON.parse),
  ]);
  const comparison = compareGraphicCompositionReports(base, candidate);
  await writeFile(resolve(values.output), `${JSON.stringify(comparison, null, 2)}\n`);
  console.log(JSON.stringify({ scenarios: comparison.scenarios.length, investigations: comparison.investigations.length, output: values.output }));
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((error) => {
    console.error(error);
    process.exit(1);
  });
}

import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

export function testIdsFromReport(report) {
  const ids = [];
  const walk = (suites) => {
    for (const suite of suites ?? []) {
      for (const spec of suite.specs ?? []) {
        const specId = spec.id ?? `${spec.file ?? suite.file}:${spec.line ?? suite.line}:${spec.title}`;
        for (const test of spec.tests ?? []) {
          ids.push(`${specId}:${test.projectId ?? test.projectName}`);
        }
      }
      walk(suite.suites);
    }
  };
  walk(report.suites);
  return ids.sort();
}

export function compareTestIds(fullReport, shardReports) {
  const expected = testIdsFromReport(fullReport);
  const shardIds = shardReports.map((report) => testIdsFromReport(report));
  const actual = shardIds.flat().sort();
  const expectedSet = new Set(expected);
  const actualSet = new Set(actual);
  const missing = expected.filter((id) => !actualSet.has(id));
  const unexpected = actual.filter((id) => !expectedSet.has(id));
  const duplicates = actual.filter((id, index) => index > 0 && id === actual[index - 1]);
  if (missing.length || unexpected.length || duplicates.length || expected.length !== actual.length) {
    throw new Error(`E2E shard union mismatch: ${JSON.stringify({
      expected: expected.length,
      actual: actual.length,
      missing: missing.slice(0, 20),
      unexpected: unexpected.slice(0, 20),
      duplicates: [...new Set(duplicates)].slice(0, 20),
    })}`);
  }
  return {
    total: expected.length,
    shards: shardIds.map((ids) => ids.length),
  };
}

function listTests(shard, shards) {
  const args = ["exec", "playwright", "test", "--list", "--reporter=json", "--workers=1"];
  if (shard !== null) args.push(`--shard=${shard}/${shards}`);
  const result = spawnSync("pnpm", args, {
    cwd: process.cwd(),
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
    env: { ...process.env, CI: "1", E2E_NO_WEBSERVER: "1" },
  });
  if (result.status !== 0) {
    throw new Error(`Playwright --list failed for shard ${shard ?? "full"}: ${result.stderr || result.stdout}`);
  }
  return JSON.parse(result.stdout);
}

function main(argv) {
  let shards = 3;
  let mergedPath = null;
  for (const argument of argv) {
    const shardMatch = argument.match(/^--shards=(\d+)$/);
    const mergedMatch = argument.match(/^--merged=(.+)$/);
    if (shardMatch) shards = Number(shardMatch[1]);
    else if (mergedMatch) mergedPath = mergedMatch[1];
    else throw new Error("Usage: node scripts/verify-e2e-shards.mjs --shards=3 [--merged=results.json]");
  }
  if (shards < 2) throw new Error("At least two shards are required");
  const full = listTests(null, shards);
  if (mergedPath) {
    const merged = JSON.parse(readFileSync(resolve(mergedPath), "utf8"));
    const result = compareTestIds(full, [merged]);
    console.log(`Merged E2E report verified: ${result.total} tests.`);
    return;
  }
  const reports = Array.from({ length: shards }, (_, index) => listTests(index + 1, shards));
  const result = compareTestIds(full, reports);
  console.log(`E2E shard union verified: ${result.total} tests; per-shard counts ${result.shards.join(", ")}.`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    main(process.argv.slice(2));
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}

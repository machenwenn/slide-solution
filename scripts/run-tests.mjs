#!/usr/bin/env node
// Recursive test discovery runner for scripts/.
// Enumerates all *.test.mjs files under scripts/ (including subdirectories),
// sorts paths for deterministic order, and invokes the Node test runner.
// Exits non-zero when no test files are found or when any test fails.
//
// Usage: node scripts/run-tests.mjs

import { readdirSync } from "node:fs";
import { resolve, relative } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";

export function collectTestFiles(dir) {
  const results = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = resolve(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectTestFiles(full));
    } else if (entry.isFile() && entry.name.endsWith(".test.mjs")) {
      results.push(full);
    }
  }
  return results;
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;

if (isMain) {
  const scriptsDir = resolve(fileURLToPath(new URL(".", import.meta.url)));
  const testFiles = collectTestFiles(scriptsDir).sort();

  if (testFiles.length === 0) {
    console.error("No test files found under scripts/");
    process.exit(1);
  }

  const repoRoot = resolve(scriptsDir, "..");
  const relativePaths = testFiles.map((f) => relative(repoRoot, f));
  console.log(`Running ${relativePaths.length} test files:`);
  for (const f of relativePaths) console.log(`  ${f}`);

  const result = spawnSync(process.execPath, ["--test", ...testFiles], {
    stdio: "inherit",
    cwd: repoRoot,
  });

  process.exit(result.status ?? 1);
}

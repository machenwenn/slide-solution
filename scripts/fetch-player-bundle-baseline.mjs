import { execFileSync } from "node:child_process";
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, resolve } from "node:path";

function parseArgs(argv) {
  const options = {};
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    const value = argv[index + 1];
    if (!value) throw new Error(`Missing value after ${argument}`);
    if (argument === "--repo") options.repo = value;
    else if (argument === "--sha") options.sha = value;
    else if (argument === "--output") options.output = value;
    else throw new Error(`Unknown argument: ${argument}`);
    index += 1;
  }
  if (!options.repo || !options.sha || !options.output) {
    throw new Error("Usage: node scripts/fetch-player-bundle-baseline.mjs --repo owner/repo --sha BASE_SHA --output DIRECTORY");
  }
  return options;
}

function ghJson(endpoint) {
  return JSON.parse(execFileSync("gh", ["api", endpoint], {
    encoding: "utf8",
    maxBuffer: 16 * 1024 * 1024,
  }));
}

function findFile(directory, name) {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = resolve(directory, entry.name);
    if (entry.isDirectory()) {
      const nested = findFile(path, name);
      if (nested) return nested;
    } else if (entry.isFile() && entry.name === name) {
      return path;
    }
  }
  return null;
}

function main() {
  const options = parseArgs(process.argv.slice(2));
  const output = resolve(process.cwd(), options.output);
  const temporary = mkdtempSync(resolve(tmpdir(), "bundle-baseline-"));
  try {
    const runs = ghJson(`repos/${options.repo}/actions/runs?head_sha=${encodeURIComponent(options.sha)}&per_page=100`);
    const candidates = (runs.workflow_runs ?? [])
      .filter((run) => run.status === "completed" && run.conclusion === "success")
      .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
    for (const run of candidates) {
      const artifacts = ghJson(`repos/${options.repo}/actions/runs/${run.id}/artifacts?per_page=100`);
      const artifact = (artifacts.artifacts ?? []).find((candidate) =>
        candidate.name === "player-bundle-report" && candidate.expired === false,
      );
      if (!artifact) continue;
      const zip = resolve(temporary, "report.zip");
      const unpacked = resolve(temporary, "unpacked");
      writeFileSync(zip, execFileSync("gh", [
        "api",
        `repos/${options.repo}/actions/artifacts/${artifact.id}/zip`,
      ], { maxBuffer: 64 * 1024 * 1024 }));
      const entries = execFileSync("unzip", ["-Z1", zip], { encoding: "utf8" }).split("\n").filter(Boolean);
      if (entries.some((entry) => entry.startsWith("/") || entry.split("/").includes(".."))) {
        throw new Error("Baseline artifact contains an unsafe path");
      }
      execFileSync("unzip", ["-q", zip, "-d", unpacked]);
      const report = findFile(unpacked, "report.json");
      if (!report) throw new Error("Baseline artifact has no report.json");
      mkdirSync(dirname(resolve(output, "baseline.json")), { recursive: true });
      copyFileSync(report, resolve(output, "baseline.json"));
      const summary = findFile(unpacked, "summary.md");
      if (summary) copyFileSync(summary, resolve(output, "baseline-summary.md"));
      console.log(`Base report found for ${options.sha} in artifact ${artifact.id}.`);
      return;
    }
    console.log("Reference unavailable; rebuild the base manually.");
  } catch (error) {
    console.warn(`Reference unavailable: ${error instanceof Error ? error.message : String(error)}`);
  } finally {
    rmSync(temporary, { recursive: true, force: true });
  }
}

try {
  main();
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}

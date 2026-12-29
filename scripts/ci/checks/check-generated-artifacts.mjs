import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

const generatedDirectoryPattern = /(?:^|\/)(node_modules|\.next|cache|out|dist|coverage|test-results|playwright-report|blob-report|artifacts)(?:\/|$)/;
const activeSnapshotPattern = /^e2e\/(?:.+\/)?[^/]+\.spec\.ts-snapshots\/[^/]+\.png$/;
const fixturePattern = /(?:^|\/)(?:fixtures?|testing\/fixtures?)(?:\/|\.|$)/;
const shaReportPattern = /(?:^|[-_])[0-9a-f]{7,40}(?:[-_.]|$)/i;
const reportNamePattern = /(?:acceptance|verification|benchmark|performance|bundle|evidence|proof|report)/i;

function block(reason, destination) {
  return { level: "block", reason, destination };
}

function warn(reason, destination) {
  return { level: "warning", reason, destination };
}

export function validateExceptions(exceptions) {
  if (!Array.isArray(exceptions)) throw new Error("Generated-artifact exceptions must be an array");
  const paths = new Set();
  for (const exception of exceptions) {
    for (const field of ["path", "reason", "consumer", "removalCondition"]) {
      if (typeof exception?.[field] !== "string" || !exception[field].trim()) {
        throw new Error(`Generated-artifact exception field ${field} must be a non-empty string`);
      }
    }
    if (/[*?[]/.test(exception.path) || exception.path.startsWith("/") || exception.path.includes("\\")) {
      throw new Error(`Generated-artifact exception path must be exact and repository-relative: ${exception.path}`);
    }
    if (paths.has(exception.path)) throw new Error(`Duplicate generated-artifact exception: ${exception.path}`);
    paths.add(exception.path);
  }
  return exceptions;
}

export function loadExceptions() {
  const config = JSON.parse(readFileSync(new URL("./generated-artifacts.config.json", import.meta.url), "utf8"));
  return validateExceptions(config.exceptions);
}

export function evaluateArtifactPath(filePath, exceptions = []) {
  const path = filePath.replace(/^\.\//, "");
  if (exceptions.some((exception) => exception.path === path)) return null;

  const generated = generatedDirectoryPattern.exec(path);
  if (generated) {
    return block(
      `tracked output in generated directory ${generated[1]}`,
      "an ignored local directory or an explicit CI artifact path",
    );
  }
  if (/(?:^|\/)trace\.zip$/.test(path) || /(?:^|\/)playwright-report\.html$/.test(path)) {
    return block("identifiable Playwright diagnostic output", "test-results/ or playwright-report/ locally and CI artifacts for review");
  }
  if (/^docs\/(?:acceptance|recette)(?:\/|$)/.test(path)) {
    return block("new evidence in a retired tracked-report directory", "docs/acceptance.md, docs/performance.md, or CI artifacts");
  }
  if (/(?:^|\/)proofs?(?:\/|$)/.test(path)) {
    return block("new raw evidence in a proof directory", "an ignored diagnostic directory or CI artifacts");
  }
  if (/(?:^|\/)VERIFICATION\.md$/.test(path)) {
    return block("a new per-change verification report", "the PR description and the canonical acceptance guide");
  }
  if (/^reports?\//.test(path)) {
    return block("a tracked root report directory", "artifacts/ locally or CI artifacts");
  }

  const basename = path.split("/").pop() ?? "";
  if (path.startsWith("docs/") && reportNamePattern.test(basename) && shaReportPattern.test(basename) && /\.(?:md|json|txt|png)$/i.test(basename)) {
    return block(
      "a SHA-labelled acceptance report in the documentation tree",
      "docs/acceptance.md, docs/performance.md, the PR description, or CI artifacts",
    );
  }
  if (path.startsWith("docs/") && shaReportPattern.test(basename) && /\.(?:png|jpe?g|webp|svg)$/i.test(basename)) {
    return warn(
      "possible raw capture with a SHA-labelled name; confirm an active documentation consumer",
      "CI artifacts for diagnostics or a precise reviewed exception for an active reference",
    );
  }
  if (activeSnapshotPattern.test(path)) return null;
  if (fixturePattern.test(path)) return null;
  return null;
}

export function parseNameStatus(input) {
  const fields = Buffer.isBuffer(input) ? input.toString("utf8").split("\0") : input.split("\0");
  if (fields.at(-1) === "") fields.pop();
  const changes = [];
  let index = 0;
  while (index < fields.length) {
    const status = fields[index++];
    const kind = status?.[0];
    if (kind === "R" || kind === "C") {
      const source = fields[index++];
      const path = fields[index++];
      if (!source || !path) throw new Error(`Incomplete ${status} record in Git name-status output`);
      changes.push({ kind, source, path });
      continue;
    }
    const path = fields[index++];
    if (!path) throw new Error(`Incomplete ${status} record in Git name-status output`);
    if (kind === "D") continue;
    if (!["A", "M", "T"].includes(kind)) throw new Error(`Unsupported Git name-status record: ${status}`);
    changes.push({ kind, path });
  }
  return changes;
}

function git(args, cwd = process.cwd()) {
  return execFileSync("git", ["-c", "core.quotePath=false", ...args], {
    cwd,
    encoding: "utf8",
    maxBuffer: 32 * 1024 * 1024,
    stdio: ["ignore", "pipe", "pipe"],
  });
}

function resolveCommit(input, label, cwd) {
  if (!input) throw new Error(`A ${label} commit is required; fetch it and pass --${label}`);
  try {
    return git(["rev-parse", "--verify", "--end-of-options", `${input}^{commit}`], cwd).trim();
  } catch {
    throw new Error(`Cannot resolve ${label} commit ${JSON.stringify(input)}; fetch the required history before comparing`);
  }
}

export function checkDiff(baseInput, headInput, exceptions = loadExceptions(), cwd = process.cwd()) {
  const base = resolveCommit(baseInput, "base", cwd);
  const head = resolveCommit(headInput, "head", cwd);
  const output = git([
    "diff",
    "--name-status",
    "-z",
    "--find-renames",
    "--find-copies",
    base,
    head,
    "--",
  ], cwd);
  const changes = parseNameStatus(output);
  const violations = [];
  const warnings = [];
  for (const change of changes) {
    const result = evaluateArtifactPath(change.path, exceptions);
    if (result?.level === "block") violations.push({ path: change.path, ...result });
    if (result?.level === "warning") warnings.push({ path: change.path, ...result });
  }
  return { changes, violations, warnings };
}

function main() {
  const { values } = parseArgs({
    options: {
      base: { type: "string", default: "" },
      head: { type: "string", default: "HEAD" },
    },
  });
  try {
    const result = checkDiff(values.base, values.head);
    for (const violation of result.violations) {
      console.error(`error: ${JSON.stringify(violation.path)}: ${violation.reason}; use ${violation.destination}`);
    }
    for (const warning of result.warnings) {
      console.warn(`warning: ${JSON.stringify(warning.path)}: ${warning.reason}; use ${warning.destination}`);
    }
    if (result.violations.length > 0) {
      process.exitCode = 1;
      return;
    }
    console.log(`Generated-artifact check passed for ${result.changes.length} changed path(s).`);
  } catch (error) {
    console.error(`error: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main();
}

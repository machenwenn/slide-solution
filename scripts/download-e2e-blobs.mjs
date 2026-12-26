import { execFileSync } from "node:child_process";
import { closeSync, mkdirSync, openSync, renameSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

export function expectedBlobNames(shards) {
  return Array.from({ length: shards }, (_, index) => `playwright-blob-${index + 1}`);
}

export function selectBlobArtifacts(artifacts, shards) {
  const expected = expectedBlobNames(shards);
  const selected = expected.map((name) => {
    const matches = artifacts.filter((artifact) =>
      artifact.name === name && artifact.expired === false,
    );
    if (matches.length !== 1) {
      throw new Error(`Expected exactly one active ${name} artifact, found ${matches.length}`);
    }
    return matches[0];
  });
  return selected;
}

export function selectBlobEntry(entries) {
  const reports = entries.filter((entry) => /^report(?:-[^/]+)?\.zip$/.test(entry));
  if (reports.length !== 1) {
    throw new Error(`Expected exactly one Playwright blob in the artifact, found ${reports.length}`);
  }
  return reports[0];
}

export function parseJsonLines(output) {
  return output
    .split(/\r?\n/)
    .filter((line) => line.trim().length > 0)
    .map((line) => JSON.parse(line));
}

function ghJsonLines(args) {
  return parseJsonLines(execFileSync("gh", ["api", ...args], {
    encoding: "utf8",
    maxBuffer: 16 * 1024 * 1024,
  }));
}

export function extractBlobReport(destination) {
  execFileSync("unzip", ["-t", destination], { stdio: "pipe" });
  const entries = execFileSync("unzip", ["-Z1", destination], { encoding: "utf8" })
    .split(/\r?\n/)
    .filter(Boolean);
  const reportEntry = selectBlobEntry(entries);
  const innerDestination = `${destination}.inner`;
  const innerDescriptor = openSync(innerDestination, "w");
  try {
    execFileSync("unzip", ["-p", destination, reportEntry], {
      stdio: ["ignore", innerDescriptor, "inherit"],
    });
  } finally {
    closeSync(innerDescriptor);
  }
  renameSync(innerDestination, destination);
  execFileSync("unzip", ["-t", destination], { stdio: "pipe" });
  return reportEntry;
}

function main(argv) {
  const options = { shards: 3 };
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    const value = argv[index + 1];
    if (!value) throw new Error(`Missing value after ${argument}`);
    if (argument === "--repo") options.repo = value;
    else if (argument === "--run-id") options.runId = value;
    else if (argument === "--shards") options.shards = Number(value);
    else if (argument === "--output") options.output = value;
    else throw new Error(`Unknown argument: ${argument}`);
    index += 1;
  }
  if (!options.repo || !options.runId || !options.output || !Number.isInteger(options.shards) || options.shards < 2) {
    throw new Error("Usage: node scripts/download-e2e-blobs.mjs --repo owner/repo --run-id RUN_ID --shards 3 --output DIRECTORY");
  }
  const artifacts = ghJsonLines([
    "--paginate",
    `repos/${options.repo}/actions/runs/${options.runId}/artifacts?per_page=100`,
    "--jq",
    ".artifacts[] | @json",
  ]);
  const selected = selectBlobArtifacts(artifacts, options.shards);
  const output = resolve(options.output);
  mkdirSync(output, { recursive: true });
  for (const artifact of selected) {
    const destination = resolve(output, `${artifact.name}.zip`);
    const descriptor = openSync(destination, "w");
    try {
      execFileSync("gh", ["api", `repos/${options.repo}/actions/artifacts/${artifact.id}/zip`], {
        stdio: ["ignore", descriptor, "inherit"],
      });
    } finally {
      closeSync(descriptor);
    }
    const reportEntry = extractBlobReport(destination);
    console.log(`Downloaded ${artifact.name} (${artifact.id}) and extracted ${reportEntry}.`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    main(process.argv.slice(2));
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}

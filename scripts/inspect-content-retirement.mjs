import { readdir, readFile } from "node:fs/promises";
import { relative, resolve, sep } from "node:path";
import { buildContentRetirementInventory } from "./content-retirement-inventory.mjs";

const usage = "Usage: pnpm exec tsx scripts/inspect-content-retirement.mjs [--dry-run]";
const root = resolve(import.meta.dirname, "..");

async function collectSources(directory) {
  const sources = {};
  const entries = await readdir(directory, { withFileTypes: true });
  entries.sort((left, right) => left.name.localeCompare(right.name));
  for (const entry of entries) {
    const path = resolve(directory, entry.name);
    if (entry.isDirectory()) {
      Object.assign(sources, await collectSources(path));
      continue;
    }
    if (!entry.isFile() || !/\.(?:ts|tsx|mts|mjs|yaml|yml)$/.test(entry.name) ||
      /\.(?:test|spec)\.[^.]+$/.test(entry.name) ||
      (entry.name === "generated.ts" && directory.endsWith("/i18n"))) {
      continue;
    }
    const pathInRepository = relative(root, path).split(sep).join("/");
    sources[pathInRepository] = await readFile(path, "utf8");
  }
  return sources;
}

async function main() {
  const args = process.argv.slice(2);
  if (args.includes("--help") || args.includes("-h")) {
    console.log([
      "Read-only Content retirement inventory. Dry-run is the default and only mode.",
      usage,
      "Technical file paths and marker counts are reported without source lines or user data.",
      "The inventory never authorizes code retirement, data writes, or production operations.",
    ].join("\n"));
    return;
  }
  if (args.some((argument) => argument !== "--dry-run")) {
    console.error(usage);
    console.error("Only the default read-only dry-run mode is available.");
    process.exitCode = 1;
    return;
  }

  try {
    const sources = {
      ...await collectSources(resolve(root, "apps/web/src")),
      ...await collectSources(resolve(root, "packages/shared/src")),
    };
    console.log(JSON.stringify(buildContentRetirementInventory(sources), null, 2));
  } catch {
    console.error("Content retirement inventory failed; no writes were performed.");
    process.exitCode = 1;
  }
}

await main();

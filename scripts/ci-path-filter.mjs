import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

export function appPatterns(workflowPath) {
  const lines = readFileSync(workflowPath, "utf8").split(/\r?\n/);
  const filterIndex = lines.findIndex((line) => line.trim() === "filters: |");
  if (filterIndex === -1) throw new Error("No paths-filter block found");
  const filterIndent = lines[filterIndex].search(/\S/);
  const appIndex = lines.findIndex((line, index) =>
    index > filterIndex && line.trim() === "app:" && line.search(/\S/) > filterIndent,
  );
  if (appIndex === -1) throw new Error("No app filter found");
  const appIndent = lines[appIndex].search(/\S/);
  const patterns = [];
  for (let index = appIndex + 1; index < lines.length; index += 1) {
    const line = lines[index];
    if (line.trim() && line.search(/\S/) <= appIndent) break;
    const match = line.match(/^\s*-\s+'([^']+)'\s*$/);
    if (match) patterns.push(match[1]);
  }
  if (patterns.length === 0) throw new Error("The app filter has no patterns");
  return patterns;
}

function globRegex(glob) {
  let source = "^";
  for (let index = 0; index < glob.length; index += 1) {
    const character = glob[index];
    if (character === "*" && glob[index + 1] === "*") {
      index += 1;
      if (glob[index + 1] === "/") {
        index += 1;
        source += "(?:.*/)?";
      } else {
        source += ".*";
      }
    } else if (character === "*") {
      source += "[^/]*";
    } else if (character === "?") {
      source += "[^/]";
    } else {
      source += character.replace(/[|\\{}()[\]^$+?.]/g, "\\$&");
    }
  }
  return new RegExp(`${source}$`);
}

export function isAppPath(path, patterns) {
  return patterns.some((pattern) => globRegex(pattern).test(path));
}

export function appPathEnabled(files, patterns) {
  return files.some((file) => isAppPath(file, patterns));
}

function main(argv) {
  const options = {};
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    const value = argv[index + 1];
    if (!value) throw new Error(`Missing value after ${argument}`);
    if (argument === "--workflow") options.workflow = value;
    else if (argument === "--files") options.files = value;
    else if (argument === "--expect-app") options.expectApp = value;
    else throw new Error(`Unknown argument: ${argument}`);
    index += 1;
  }
  if (!options.workflow || !options.files || !["true", "false"].includes(options.expectApp)) {
    throw new Error("Usage: node scripts/ci-path-filter.mjs --workflow .github/workflows/ci.yml --files files.txt --expect-app true|false");
  }
  const patterns = appPatterns(resolve(options.workflow));
  const files = readFileSync(options.files, "utf8").split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const actual = appPathEnabled(files, patterns);
  const expected = options.expectApp === "true";
  console.log(`Cumulative PR files: ${files.length}; app=${actual}; expected=${expected}`);
  if (actual !== expected) {
    throw new Error(`Path filter mismatch: action returned ${options.expectApp}, cumulative files require ${actual}`);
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

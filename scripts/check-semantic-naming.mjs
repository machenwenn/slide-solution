import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

const branchPrefixes = new Set([
  "feat",
  "fix",
  "hotfix",
  "docs",
  "refactor",
  "perf",
  "test",
  "ci",
  "chore",
  "build",
]);

const opaquePatterns = [
  /\bspec(?:ification)?\s*(?:commits?|lots?|§)\s*\d+/i,
  /\bcommits?\s+\d+\b/i,
  /\blots?\s+\d+[a-z]?\b/i,
  /\blot\s+[A-H]\b/i,
  /\b[A-H]'s\b/,
  /\b[A-H]-only\b/,
  /\b(?:base|classic|graphic)[/-][A-H]\b/,
  /\b[A-H][/-](?:base|classic|graphic)\b/,
  /\b[A-H](?:\s*\/\s*[A-H])+\b/,
];

const frenchProvenancePatterns = [
  /\brecette\b/i,
  /\bps[ée]cification\b/i,
  /\bbranche\b/i,
  /\bContrat\s+du\s+document\b/i,
  /\bfiabilisation\s+d['’]Annuler\b/i,
];

const metadataPaths = new Set(["docs/spec-traceability.md"]);

function isMetadataPath(filePath) {
  return filePath.startsWith("specs/") || metadataPaths.has(filePath);
}

function isGeneratedPath(filePath) {
  return filePath === "packages/shared/src/i18n/generated.ts";
}

function isLocalePath(filePath) {
  return filePath.startsWith("packages/shared/src/i18n/locales/");
}

function isCommentOrProse(filePath, line) {
  if (filePath.endsWith(".md") || filePath === "commit subject") return true;
  return /^\s*(?:#|\/\/|\/\*|\*|<!--)/.test(line);
}

function isLocalizedValue(filePath, line) {
  return isLocalePath(filePath) && !/^\s*#/.test(line);
}

export function findOpaqueNaming(line, filePath = "") {
  if (!line || isMetadataPath(filePath) || isGeneratedPath(filePath) || isLocalizedValue(filePath, line)) {
    return [];
  }
  const matches = opaquePatterns.filter((pattern) => pattern.test(line)).map(String);
  if (isCommentOrProse(filePath, line)) {
    matches.push(...frenchProvenancePatterns.filter((pattern) => pattern.test(line)).map(String));
  }
  return matches;
}

export function findOpaquePath(filePath) {
  if (!filePath || isMetadataPath(filePath) || isGeneratedPath(filePath)) return [];
  const violations = [];
  if (/(?:^|\/)(?:recette|lots?[-_]?\d+[a-z]?|spec[-_]?commits?[-_]?\d+)(?:\/|\.|$)/i.test(filePath)) {
    violations.push("opaque specification or acceptance path");
  }
  if (/^(?:docs\/acceptance\/|artifacts\/)/.test(filePath) && /(?:^|\/)[a-h](?:\.|-[a-z0-9-]+\.)/i.test(filePath)) {
    violations.push("single-letter artifact name");
  }
  return violations;
}

export function validateBranchName(branch, baseRef = "") {
  if (!branch || branch === "dev" || branch === "main") return [];
  const violations = [];
  const sessionBranch = /^vibe\/([a-z]+)-(.+)-(\d{6})$/.exec(branch);
  const slash = branch.indexOf("/");
  const prefix = sessionBranch?.[1] ?? (slash === -1 ? "" : branch.slice(0, slash));
  const slug = sessionBranch?.[2] ?? (slash === -1 ? "" : branch.slice(slash + 1));
  if (!branchPrefixes.has(prefix)) {
    violations.push(`branch "${branch}" must use one approved prefix`);
  }
  if (!slug || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) {
    violations.push(`branch "${branch}" must use a lowercase hyphenated semantic slug`);
    return violations;
  }
  const segments = slug.split("-");
  if (segments.some((segment) => /^[a-z]$/.test(segment) || /^\d+$/.test(segment))) {
    violations.push(`branch "${branch}" contains an opaque single-letter or numeric segment`);
  }
  if (/(?:^|-)(?:recette|wip|tmp|temp)(?:-|$)/i.test(slug) || /(?:^|-)(?:lots?|spec|specs|commits?)[-]?\d+[a-z]?(?:-|$)/i.test(slug)) {
    violations.push(`branch "${branch}" contains an opaque specification identifier`);
  }
  if (slug.split("-").length < 2 && slug.length < 5) {
    violations.push(`branch "${branch}" is too short to describe the change`);
  }
  if (baseRef && !["dev", "main"].includes(baseRef)) {
    violations.push(`pull request base "${baseRef}" must be dev or main`);
  }
  return violations;
}

export function scanNamingDiff(diff) {
  const violations = [];
  let filePath = "";
  let newLine = 0;
  let newFile = false;

  const checkPath = () => {
    for (const violation of findOpaquePath(filePath)) {
      violations.push(`${filePath}: ${violation}`);
    }
  };

  for (const line of diff.split("\n")) {
    if (line.startsWith("diff --git ")) {
      filePath = "";
      newFile = false;
      continue;
    }
    if (line.startsWith("new file mode ")) {
      newFile = true;
      continue;
    }
    if (line.startsWith("rename to ")) {
      filePath = line.slice("rename to ".length);
      checkPath();
      continue;
    }
    if (line.startsWith("+++ ")) {
      const headerPath = line.slice(4);
      filePath = headerPath === "/dev/null" ? "" : headerPath.replace(/^b\//, "");
      if (newFile && filePath) checkPath();
      continue;
    }
    const hunk = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line);
    if (hunk) {
      newLine = Number(hunk[1]);
      continue;
    }
    if (!filePath) continue;
    if (line.startsWith("+")) {
      const patterns = findOpaqueNaming(line.slice(1), filePath);
      if (patterns.length > 0) {
        violations.push(`${filePath}:${newLine}: opaque naming ${patterns.join(", ")}`);
      }
      newLine += 1;
    } else if (line.startsWith(" ")) {
      newLine += 1;
    }
  }
  return violations;
}

export function scanCommitSubjects(subjects) {
  const violations = [];
  for (const subject of subjects) {
    const patterns = findOpaqueNaming(subject, "commit subject");
    if (patterns.length > 0) {
      violations.push(`commit "${subject}": opaque naming ${patterns.join(", ")}`);
    }
  }
  return violations;
}

function git(args) {
  return execFileSync("git", ["-c", "core.quotePath=false", ...args], {
    encoding: "utf8",
    maxBuffer: 32 * 1024 * 1024,
  });
}

function main() {
  const { values } = parseArgs({
    options: {
      base: { type: "string", default: "" },
      head: { type: "string", default: "HEAD" },
      branch: { type: "string", default: "" },
      "base-ref": { type: "string", default: "" },
    },
  });
  const violations = validateBranchName(values.branch, values["base-ref"]);
  if (values.base) {
    git(["rev-parse", "--verify", `${values.base}^{commit}`]);
    git(["rev-parse", "--verify", `${values.head}^{commit}`]);
    const diff = git(["diff", "--unified=0", "--no-color", "--find-renames", values.base, values.head, "--"]);
    violations.push(...scanNamingDiff(diff));
    const subjects = git(["log", "--no-merges", "--format=%s", `${values.base}..${values.head}`])
      .split("\n")
      .filter(Boolean);
    violations.push(...scanCommitSubjects(subjects));
  }
  if (violations.length > 0) {
    for (const violation of violations) console.error(`error: ${violation}`);
    process.exitCode = 1;
    return;
  }
  console.log("Semantic naming check passed for the branch and all new changes.");
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main();
}

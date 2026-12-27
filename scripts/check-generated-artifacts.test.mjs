import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, resolve } from "node:path";
import test from "node:test";
import {
  evaluateArtifactPath,
  parseNameStatus,
  validateExceptions,
} from "./check-generated-artifacts.mjs";

const script = resolve(import.meta.dirname, "check-generated-artifacts.mjs");

const pathCases = [
  ["playwright-report/index.html", "block"],
  ["test-results/trace.zip", "block"],
  ["docs/acceptance/report-1234567.md", "block"],
  ["apps/web/src/components/content-graphic/render/proofs/capture.png", "block"],
  ["e2e/fixtures/library/page.json", "allow"],
  ["e2e/visual/visual.spec.ts-snapshots/home-desktop-chromium-linux.png", "allow"],
  ["apps/web/public/images/logo.svg", "allow"],
  ["docs/acceptance.md", "allow"],
  ["docs/performance.md", "allow"],
  ["docs/diagram-1234567.png", "warning"],
];

for (const [path, expected] of pathCases) {
  test(`artifact policy returns ${expected} for ${path}`, () => {
    assert.equal(evaluateArtifactPath(path)?.level ?? "allow", expected);
  });
}

test("a precise reviewed exception allows one generated path", () => {
  const exception = {
    path: "artifacts/review/report.json",
    reason: "Active comparison reference",
    consumer: "e2e/visual/visual.spec.ts",
    removalCondition: "Remove when the comparison is retired",
  };
  assert.deepEqual(validateExceptions([exception]), [exception]);
  assert.equal(evaluateArtifactPath(exception.path, [exception]), null);
  assert.equal(evaluateArtifactPath("artifacts/review/other.json", [exception])?.level, "block");
});

test("exception paths reject wildcards and incomplete metadata", () => {
  const exception = {
    path: "artifacts/*",
    reason: "Active comparison reference",
    consumer: "e2e/visual/visual.spec.ts",
    removalCondition: "Remove when the comparison is retired",
  };
  assert.throws(() => validateExceptions([exception]), /exact and repository-relative/);
  assert.throws(() => validateExceptions([{ ...exception, path: "artifacts/report.json", consumer: "" }]), /consumer/);
});

test("NUL parsing checks rename destinations with spaces and Unicode", () => {
  const changes = parseNameStatus("R100\0docs/guide.md\0test-results/rapport été final.zip\0");
  assert.deepEqual(changes, [{ kind: "R", source: "docs/guide.md", path: "test-results/rapport été final.zip" }]);
  assert.equal(evaluateArtifactPath(changes[0].path)?.level, "block");
});

test("NUL parsing checks copy destinations and ignores deletions", () => {
  assert.deepEqual(parseNameStatus("C100\0docs/guide.md\0artifacts/report.json\0"), [
    { kind: "C", source: "docs/guide.md", path: "artifacts/report.json" },
  ]);
  assert.deepEqual(parseNameStatus("D\0docs/acceptance/old.md\0"), []);
  assert.deepEqual(parseNameStatus(""), []);
});

function git(root, args) {
  return execFileSync("git", args, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}

function makeRepository(t) {
  const root = mkdtempSync(resolve(tmpdir(), "generated-artifacts-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  git(root, ["init", "--quiet"]);
  git(root, ["config", "user.email", "tests@example.com"]);
  git(root, ["config", "user.name", "Artifact Tests"]);
  writeFileSync(resolve(root, "README.md"), "base\n");
  git(root, ["add", "--", "README.md"]);
  git(root, ["commit", "--quiet", "-m", "chore: add base document"]);
  return { root, base: git(root, ["rev-parse", "HEAD"]) };
}

function commitFile(root, path, content, message) {
  const destination = resolve(root, path);
  mkdirSync(dirname(destination), { recursive: true });
  writeFileSync(destination, content);
  git(root, ["add", "--", path]);
  git(root, ["commit", "--quiet", "-m", message]);
}

function runGuard(root, base, head = "HEAD") {
  return spawnSync(process.execPath, [script, "--base", base, "--head", head], {
    cwd: root,
    encoding: "utf8",
  });
}

test("the cumulative diff still rejects a forbidden file added before a documentation commit", (t) => {
  const { root, base } = makeRepository(t);
  commitFile(root, "playwright-report/index.html", "report\n", "test: add generated report");
  commitFile(root, "docs/acceptance.md", "# Acceptance\n", "docs: add canonical guide");
  const result = runGuard(root, base);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /playwright-report\/index\.html/);
});

test("a forbidden file added and removed before the head is accepted", (t) => {
  const { root, base } = makeRepository(t);
  commitFile(root, "test-results/trace.zip", "trace\n", "test: add temporary trace");
  git(root, ["rm", "--quiet", "--", "test-results/trace.zip"]);
  git(root, ["commit", "--quiet", "-m", "test: remove temporary trace"]);
  const result = runGuard(root, base);
  assert.equal(result.status, 0, result.stderr);
});

test("a rename to a generated Unicode path is rejected", (t) => {
  const { root, base } = makeRepository(t);
  commitFile(root, "docs/guide.md", "guide\n", "docs: add source guide");
  const baseWithGuide = git(root, ["rev-parse", "HEAD"]);
  mkdirSync(resolve(root, "test-results"), { recursive: true });
  git(root, ["mv", "--", "docs/guide.md", "test-results/rapport été final.zip"]);
  git(root, ["commit", "--quiet", "-m", "test: rename diagnostic output"]);
  const result = runGuard(root, baseWithGuide);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /rapport été final\.zip/);
  assert.equal(base, git(root, ["rev-parse", "HEAD~2"]));
});

test("deletions and renames toward legitimate destinations are accepted", (t) => {
  const { root, base } = makeRepository(t);
  commitFile(root, "docs/acceptance/old.md", "old\n", "docs: add historical report");
  commitFile(root, "test-results/old.zip", "old\n", "test: add historical trace");
  const baseWithFiles = git(root, ["rev-parse", "HEAD"]);
  git(root, ["rm", "--quiet", "--", "docs/acceptance/old.md"]);
  mkdirSync(resolve(root, "docs"), { recursive: true });
  git(root, ["mv", "--", "test-results/old.zip", "docs/guide.md"]);
  git(root, ["commit", "--quiet", "-m", "docs: move evidence to a canonical guide"]);
  const result = runGuard(root, baseWithFiles);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(base, git(root, ["rev-parse", "HEAD~3"]));
});

test("modifying an existing generated file is rejected", (t) => {
  const { root, base } = makeRepository(t);
  commitFile(root, "playwright-report/index.html", "before\n", "test: add generated report");
  const baseWithReport = git(root, ["rev-parse", "HEAD"]);
  commitFile(root, "playwright-report/index.html", "after\n", "test: modify generated report");
  const result = runGuard(root, baseWithReport);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /playwright-report\/index\.html/);
  assert.equal(base, git(root, ["rev-parse", "HEAD~2"]));
});

test("an unavailable base fails visibly instead of comparing an empty diff", (t) => {
  const { root } = makeRepository(t);
  const result = runGuard(root, "deadbeef");
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Cannot resolve base commit/);
});

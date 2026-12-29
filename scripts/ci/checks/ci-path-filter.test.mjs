import assert from "node:assert/strict";
import { resolve } from "node:path";
import test from "node:test";
import { appPathEnabled, appPatterns, isAppPath } from "./ci-path-filter.mjs";

const patterns = appPatterns(resolve(import.meta.dirname, "../../../.github/workflows/ci.yml"));

test("documentation-only and workflow-only PRs stay outside the heavy app filter", () => {
  assert.equal(appPathEnabled(["README.md", "docs/architecture.md"], patterns), false);
  assert.equal(appPathEnabled([".github/workflows/ci.yml", "scripts/ci/bundle/player-bundle.mjs"], patterns), false);
});

test("an application change followed by documentation remains included cumulatively", () => {
  const cumulativePrFiles = [
    "apps/web/src/app/play/play-client.tsx",
    "docs/player-bundle.md",
    "README.md",
  ];
  assert.equal(appPathEnabled(cumulativePrFiles, patterns), true);
  assert.equal(appPathEnabled(cumulativePrFiles.slice(1), patterns), false);
});

test("test configuration, E2E, packages and dependency files enable the app filter", () => {
  for (const file of [
    "playwright.config.ts",
    "e2e/auth/auth.spec.ts",
    "packages/shared/src/session/session.ts",
    "prisma/schema.prisma",
    "package.json",
    "pnpm-lock.yaml",
    "pnpm-workspace.yaml",
    ".npmrc",
    ".nvmrc",
  ]) {
    assert.equal(isAppPath(file, patterns), true, file);
  }
});

test("glob matching does not confuse root files with nested paths", () => {
  assert.equal(isAppPath("package.json", patterns), true);
  assert.equal(isAppPath("nested/package.json", patterns), false);
  assert.equal(isAppPath("apps/web/package.json", patterns), true);
  assert.equal(isAppPath("documentation/playwright.config.ts", patterns), false);
});

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, resolve } from "node:path";
import test from "node:test";
import {
  BUNDLE_REPORT_SCHEMA_VERSION,
  collectBundleReport,
  compareBundleReports,
  formatBundleSummary,
} from "./player-bundle.mjs";

function write(path, content) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content);
}

function fixture(t) {
  const root = mkdtempSync(resolve(tmpdir(), "player-bundle-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const buildDir = resolve(root, "apps/web/.next");
  write(resolve(root, "apps/web/node_modules/next/package.json"), JSON.stringify({ version: "15.5.29" }));
  const manifest = {
    pages: {
      "/layout": ["static/chunks/shared-a1.js", "static/chunks/layout-b2.js", "static/chunks/layout.css"],
      "/play/page": ["static/chunks/shared-a1.js", "static/chunks/play-c3.js"],
      "/host/[pin]/page": ["static/chunks/shared-a1.js", "static/chunks/editor-d4.js"],
    },
  };
  write(resolve(buildDir, "app-build-manifest.json"), JSON.stringify(manifest));
  for (const [name, content] of Object.entries({
    "shared-a1.js": "console.log('shared');\n",
    "layout-b2.js": "console.log('layout');\n",
    "play-c3.js": "console.log('play');\n",
    "editor-d4.js": "console.log('editor');\n",
    "dynamic-e5.js": "console.log('dynamic');\n",
    "layout.css": "body{}\n",
  })) {
    write(resolve(buildDir, "static/chunks", name), content);
  }
  return { root, buildDir };
}

function addMap(buildDir, name, source, content) {
  write(resolve(buildDir, "static/chunks", `${name}.map`), JSON.stringify({
    sources: [source],
    sourcesContent: [content],
  }));
}

function reportWithGzip(gzipBytes, overrides = {}) {
  return {
    schemaVersion: BUNDLE_REPORT_SCHEMA_VERSION,
    sha: overrides.sha ?? "current-sha",
    generatedAt: "2026-12-26T00:00:00.000Z",
    environment: { node: "24.0.0", nodeMajor: "24", next: "15.5.29", ...overrides.environment },
    routes: [{
      route: "/play",
      fileCount: 1,
      totals: { rawBytes: gzipBytes * 2, gzipBytes, brotliBytes: gzipBytes - 1000, fileCount: 1 },
      files: [],
    }],
  };
}

test("collects deduplicated initial JS per route and excludes CSS and dynamic imports", (t) => {
  const { root, buildDir } = fixture(t);
  const report = collectBundleReport({
    repoRoot: root,
    buildDir,
    routes: ["/play", "/host/[pin]"],
    sha: "abc123",
    now: new Date("2026-12-26T00:00:00.000Z"),
  });

  const play = report.routes.find((route) => route.route === "/play");
  const host = report.routes.find((route) => route.route === "/host/[pin]");
  assert.deepEqual(play.files.map((file) => file.path), [
    "static/chunks/shared-a1.js",
    "static/chunks/layout-b2.js",
    "static/chunks/play-c3.js",
  ]);
  assert.deepEqual(host.files.map((file) => file.path), [
    "static/chunks/shared-a1.js",
    "static/chunks/layout-b2.js",
    "static/chunks/editor-d4.js",
  ]);
  assert.equal(play.fileCount, 3);
  assert.equal(play.totals.rawBytes, play.files.reduce((sum, file) => sum + file.rawBytes, 0));
  assert.ok(play.totals.gzipBytes > 0);
  assert.ok(play.totals.brotliBytes > 0);
  assert.ok(!report.routes.some((route) => route.files.some((file) => file.path.includes("dynamic"))));
  assert.equal(report.environment.next, "15.5.29");
  assert.equal(report.sha, "abc123");
});

test("accepts changed chunk filenames without hardcoded hashes", (t) => {
  const { root, buildDir } = fixture(t);
  const manifestPath = resolve(buildDir, "app-build-manifest.json");
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
  manifest.pages["/play/page"] = ["static/chunks/shared-a1.js", "static/chunks/new-name-999.js"];
  write(manifestPath, JSON.stringify(manifest));
  write(resolve(buildDir, "static/chunks/new-name-999.js"), "console.log('new');\n");

  const report = collectBundleReport({ repoRoot: root, buildDir, sha: "abc" });
  assert.ok(report.routes[0].files.some((file) => file.path.endsWith("new-name-999.js")));
});

test("fails visibly for a missing manifest, route or initial chunk", (t) => {
  const { root, buildDir } = fixture(t);
  assert.throws(
    () => collectBundleReport({ repoRoot: root, buildDir: resolve(root, "missing"), sha: "abc" }),
    /Build manifest is missing/,
  );
  assert.throws(
    () => collectBundleReport({ repoRoot: root, buildDir, routes: ["/missing"], sha: "abc" }),
    /Route \/missing is missing/,
  );
  rmSync(resolve(buildDir, "static/chunks/play-c3.js"));
  assert.throws(
    () => collectBundleReport({ repoRoot: root, buildDir, sha: "abc" }),
    /Initial chunk is missing/,
  );
});

test("comparison requires both experimental warning thresholds and never creates a gate", () => {
  const baseline = reportWithGzip(100_000, { sha: "base" });
  const warning = compareBundleReports(reportWithGzip(115_000), baseline);
  assert.equal(warning.routes[0].experimentalWarning, true);
  assert.equal(warning.routes[0].gzip.deltaBytes, 15_000);
  assert.equal(warning.routes[0].gzip.deltaPercent, 15);
  assert.equal(compareBundleReports(reportWithGzip(109_000), baseline).routes[0].experimentalWarning, false);
  assert.equal(compareBundleReports(reportWithGzip(106_000), baseline).routes[0].experimentalWarning, false);
  const summary = formatBundleSummary(reportWithGzip(115_000), warning);
  assert.match(summary, /does not block merging/);
  assert.match(summary, /No byte-size threshold is a release gate/);
});

test("missing or incompatible references are reported as unavailable", () => {
  const current = reportWithGzip(100_000);
  assert.equal(compareBundleReports(current, null).status, "unavailable");
  assert.match(formatBundleSummary(current), /Reference unavailable; rebuild the base manually/);
  const oldSchema = { ...reportWithGzip(90_000), schemaVersion: 0 };
  assert.equal(compareBundleReports(current, oldSchema).status, "unavailable");
  assert.equal(compareBundleReports(current, { schemaVersion: 1, routes: [{ route: "/play" }] }).status, "unavailable");
  const differentEnvironment = compareBundleReports(current, reportWithGzip(90_000, {
    environment: { node: "22.0.0", nodeMajor: "22", next: "15.0.0" },
  }));
  assert.equal(differentEnvironment.warnings.length, 2);
});

test("module analysis covers all build chunks but keeps source content private", (t) => {
  const { root, buildDir } = fixture(t);
  for (const [name, source] of Object.entries({
    "shared-a1.js": "webpack://shared/index.js",
    "layout-b2.js": "webpack://app/layout.tsx",
    "play-c3.js": "webpack://app/play.tsx",
    "editor-d4.js": "webpack://app/editor.tsx",
    "dynamic-e5.js": "webpack://app/dynamic.tsx",
  })) {
    addMap(buildDir, name, source, `// ${source}\n`);
  }
  const report = collectBundleReport({ repoRoot: root, buildDir, sha: "abc", includeModules: true });
  assert.ok(!report.routes[0].files.some((file) => file.path.includes("dynamic")));
  assert.ok(report.moduleAnalysis.files.some((file) => file.path.includes("dynamic-e5.js")));
  const playChunk = report.moduleAnalysis.files.find((file) => file.path.includes("play-c3.js"));
  assert.equal(playChunk.modules[0].source, "webpack://app/play.tsx");
  assert.equal(typeof playChunk.modules[0].sourceContentBytes, "number");
  assert.ok(!JSON.stringify(report).includes("sourcesContent"));

  rmSync(resolve(buildDir, "static/chunks/dynamic-e5.js.map"));
  const withMissingMap = collectBundleReport({ repoRoot: root, buildDir, sha: "abc", includeModules: true });
  assert.equal(withMissingMap.moduleAnalysis.warnings.length, 1);
  assert.match(withMissingMap.moduleAnalysis.warnings[0], /unavailable, not zero/);
  assert.match(formatBundleSummary(withMissingMap), /source map\(s\) unavailable/);
});

test("CLI writes reports and returns a visible error without a zero report on failure", (t) => {
  const { root, buildDir } = fixture(t);
  const script = resolve(import.meta.dirname, "player-bundle.mjs");
  const output = resolve(root, "artifacts/report.json");
  const summary = resolve(root, "artifacts/summary.md");
  const success = spawnSync(process.execPath, [
    script,
    "--repo-root", root,
    "--build-dir", buildDir,
    "--sha", "abc123",
    "--output", output,
    "--summary", summary,
    "--baseline", resolve(root, "missing-base.json"),
  ], { encoding: "utf8" });
  assert.equal(success.status, 0, success.stderr);
  assert.equal(JSON.parse(readFileSync(output, "utf8")).sha, "abc123");
  assert.match(readFileSync(summary, "utf8"), /Reference unavailable/);

  const failedOutput = resolve(root, "artifacts/failed.json");
  const failure = spawnSync(process.execPath, [
    script,
    "--repo-root", root,
    "--build-dir", resolve(root, "missing-build"),
    "--sha", "abc123",
    "--output", failedOutput,
  ], { encoding: "utf8" });
  assert.equal(failure.status, 1);
  assert.match(failure.stderr, /Player bundle collection failed/);
  assert.equal(existsSync(failedOutput), false);
});

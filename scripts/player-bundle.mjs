import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  writeFileSync,
} from "node:fs";
import { dirname, relative, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";
import {
  brotliCompressSync,
  constants as zlibConstants,
  gzipSync,
} from "node:zlib";

export const BUNDLE_REPORT_SCHEMA_VERSION = 1;
export const EXPERIMENTAL_GZIP_WARNING_BYTES = 10 * 1024;
export const EXPERIMENTAL_GZIP_WARNING_PERCENT = 5;

function readJson(path, label) {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    throw new Error(`${label} could not be read: ${path}`, { cause: error });
  }
}

function nextVersion(repoRoot) {
  const candidates = [
    resolve(repoRoot, "apps/web/node_modules/next/package.json"),
    resolve(repoRoot, "node_modules/next/package.json"),
  ];
  const path = candidates.find((candidate) => existsSync(candidate));
  if (!path) throw new Error("Next.js package version could not be located");
  return readJson(path, "Next.js package").version;
}

function manifestRouteKey(pages, route) {
  const normalized = route === "/" ? "" : route.replace(/\/$/, "");
  const candidates = normalized === "/layout"
    ? ["/layout"]
    : [`${normalized}/page`, normalized];
  const key = candidates.find((candidate) => Array.isArray(pages[candidate]));
  if (!key) throw new Error(`Route ${route} is missing from app-build-manifest.json`);
  return key;
}

function initialChunkEntries(manifest, route) {
  if (!manifest || typeof manifest !== "object" || !manifest.pages || typeof manifest.pages !== "object") {
    throw new Error("app-build-manifest.json has no pages object");
  }
  const layoutKey = manifestRouteKey(manifest.pages, "/layout");
  const routeKey = manifestRouteKey(manifest.pages, route);
  return {
    routeKey,
    entries: [...new Set(
      [...manifest.pages[layoutKey], ...manifest.pages[routeKey]]
        .filter((entry) => typeof entry === "string" && entry.endsWith(".js")),
    )],
  };
}

function chunkPath(buildDir, entry) {
  const root = resolve(buildDir);
  const path = resolve(root, entry);
  if (path !== root && !path.startsWith(`${root}${sep}`)) {
    throw new Error(`Chunk path escapes the build directory: ${entry}`);
  }
  if (!existsSync(path)) throw new Error(`Initial chunk is missing: ${path}`);
  return path;
}

function compressedSizes(content) {
  return {
    rawBytes: content.length,
    gzipBytes: gzipSync(content, { level: 9 }).length,
    brotliBytes: brotliCompressSync(content, {
      params: { [zlibConstants.BROTLI_PARAM_QUALITY]: 11 },
    }).length,
  };
}

function sourceModules(mapPath) {
  const map = readJson(mapPath, "Source map");
  if (!Array.isArray(map.sources)) throw new Error(`Source map has no sources: ${mapPath}`);
  return map.sources.map((source, index) => ({
    source: String(source),
    sourceContentBytes: Array.isArray(map.sourcesContent) && typeof map.sourcesContent[index] === "string"
      ? Buffer.byteLength(map.sourcesContent[index], "utf8")
      : null,
  }));
}

function walkJavaScriptFiles(directory) {
  if (!existsSync(directory)) return [];
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = resolve(directory, entry.name);
    if (entry.isDirectory()) return walkJavaScriptFiles(path);
    return entry.isFile() && entry.name.endsWith(".js") ? [path] : [];
  });
}

function moduleAnalysis(buildDir) {
  const chunksRoot = resolve(buildDir, "static/chunks");
  const files = walkJavaScriptFiles(chunksRoot).sort().map((path) => {
    const mapPath = `${path}.map`;
    const chunk = relative(resolve(buildDir), path).split(sep).join("/");
    if (!existsSync(mapPath)) {
      return { path: chunk, sourceMapAvailable: false, modules: [] };
    }
    return {
      path: chunk,
      sourceMapAvailable: true,
      modules: sourceModules(mapPath),
    };
  });
  const warnings = files
    .filter((file) => !file.sourceMapAvailable)
    .map((file) => `Source map unavailable for ${file.path}; module list is unavailable, not zero.`);
  return { files, warnings };
}

export function collectBundleReport({
  repoRoot,
  buildDir = resolve(repoRoot, "apps/web/.next"),
  routes = ["/play"],
  sha,
  now = new Date(),
  includeModules = false,
}) {
  if (!sha) throw new Error("A built commit SHA is required");
  if (routes.length === 0) throw new Error("At least one route is required");
  const manifestPath = resolve(buildDir, "app-build-manifest.json");
  if (!existsSync(manifestPath)) throw new Error(`Build manifest is missing: ${manifestPath}`);
  const manifest = readJson(manifestPath, "Build manifest");
  const routeReports = routes.map((route) => {
    const { routeKey, entries } = initialChunkEntries(manifest, route);
    const files = entries.map((entry) => {
      const path = chunkPath(buildDir, entry);
      return {
        path: entry,
        ...compressedSizes(readFileSync(path)),
      };
    });
    const totals = files.reduce((sum, file) => ({
      rawBytes: sum.rawBytes + file.rawBytes,
      gzipBytes: sum.gzipBytes + file.gzipBytes,
      brotliBytes: sum.brotliBytes + file.brotliBytes,
    }), { rawBytes: 0, gzipBytes: 0, brotliBytes: 0 });
    return {
      route,
      manifestKey: routeKey,
      fileCount: files.length,
      totals: { ...totals, fileCount: files.length },
      files,
    };
  });
  return {
    schemaVersion: BUNDLE_REPORT_SCHEMA_VERSION,
    sha,
    generatedAt: now.toISOString(),
    environment: {
      node: process.version,
      nodeMajor: process.versions.node.split(".")[0],
      next: nextVersion(repoRoot),
      platform: process.platform,
      arch: process.arch,
    },
    method: "Union of /layout and route manifest entries; deduplicated JavaScript only; gzip level 9; Brotli quality 11.",
    routes: routeReports,
    ...(includeModules ? {
      moduleAnalysis: {
        scope: "all build chunks",
        attribution: "Source paths and uncompressed source-content bytes only; compressed sizes are measured per chunk, not per module.",
        ...moduleAnalysis(buildDir),
      },
    } : {}),
  };
}

function delta(current, baseline) {
  const bytes = current - baseline;
  return {
    baseline,
    current,
    deltaBytes: bytes,
    deltaPercent: baseline === 0 ? null : (bytes / baseline) * 100,
  };
}

function validBaselineReport(baseline) {
  return baseline && typeof baseline === "object" && Array.isArray(baseline.routes) &&
    baseline.routes.every((route) => route && typeof route.route === "string" &&
      ["rawBytes", "gzipBytes", "brotliBytes"].every((metric) =>
        Number.isFinite(route.totals?.[metric]),
      ));
}

export function compareBundleReports(current, baseline) {
  if (!baseline) {
    return { status: "unavailable", message: "Reference unavailable; rebuild the base manually." };
  }
  if (!validBaselineReport(baseline)) {
    return { status: "unavailable", message: "Reference unavailable: malformed report; rebuild the base manually." };
  }
  if (baseline.schemaVersion !== current.schemaVersion) {
    return { status: "unavailable", message: "Reference unavailable: report schema versions differ; rebuild the base manually." };
  }
  const warnings = [];
  if (baseline.environment?.nodeMajor !== current.environment.nodeMajor) {
    warnings.push(`Node major differs: base ${baseline.environment?.nodeMajor ?? "unknown"}, current ${current.environment.nodeMajor}.`);
  }
  if (baseline.environment?.next !== current.environment.next) {
    warnings.push(`Next.js differs: base ${baseline.environment?.next ?? "unknown"}, current ${current.environment.next}.`);
  }
  return {
    status: "comparable",
    baselineSha: baseline.sha,
    baselineGeneratedAt: baseline.generatedAt,
    warnings,
    routes: current.routes.map((route) => {
      const base = baseline.routes?.find((candidate) => candidate.route === route.route);
      if (!base) {
        return { route: route.route, status: "unavailable", message: "Reference unavailable for this route; rebuild the base manually." };
      }
      const gzip = delta(route.totals.gzipBytes, base.totals.gzipBytes);
      const experimentalWarning = gzip.deltaBytes > EXPERIMENTAL_GZIP_WARNING_BYTES &&
        gzip.deltaPercent !== null && gzip.deltaPercent > EXPERIMENTAL_GZIP_WARNING_PERCENT;
      return {
        route: route.route,
        status: "comparable",
        raw: delta(route.totals.rawBytes, base.totals.rawBytes),
        gzip,
        brotli: delta(route.totals.brotliBytes, base.totals.brotliBytes),
        experimentalWarning,
      };
    }),
  };
}

function bytes(value) {
  return `${value} B (${(value / 1024).toFixed(1)} KiB)`;
}

function deltaText(metric) {
  const percent = metric.deltaPercent === null ? "n/a" : `${metric.deltaPercent.toFixed(2)}%`;
  return `${metric.deltaBytes >= 0 ? "+" : ""}${metric.deltaBytes} B / ${percent}`;
}

export function formatBundleSummary(report, comparison = compareBundleReports(report, null)) {
  const moduleWarnings = report.moduleAnalysis?.warnings ?? [];
  const lines = [
    "## Player bundle report",
    "",
    `Built SHA: \`${report.sha}\``,
    `Node: ${report.environment.node}; Next.js: ${report.environment.next}; generated: ${report.generatedAt}`,
    "",
    "Initial JavaScript is the deduplicated union of `/layout` and each route's manifest entries. CSS and dynamic imports are excluded.",
    "",
    "| Route | Files | Raw | Gzip | Brotli |",
    "| --- | ---: | ---: | ---: | ---: |",
    ...report.routes.map((route) =>
      `| ${route.route} | ${route.fileCount} | ${bytes(route.totals.rawBytes)} | ${bytes(route.totals.gzipBytes)} | ${bytes(route.totals.brotliBytes)} |`,
    ),
    ...(report.moduleAnalysis ? [
      "",
      `Module analysis: ${report.moduleAnalysis.files.length} build chunks; ${moduleWarnings.length} source map(s) unavailable.`,
      ...moduleWarnings.map((warning) => `- ${warning}`),
    ] : []),
    "",
    "### Base comparison",
    "",
  ];
  if (comparison.status === "unavailable") {
    lines.push(comparison.message, "");
    return `${lines.join("\n")}\n`;
  }
  lines.push(`Base SHA: \`${comparison.baselineSha}\``, "");
  for (const warning of comparison.warnings) lines.push(`- Environment note: ${warning}`);
  if (comparison.warnings.length > 0) lines.push("");
  lines.push(
    "| Route | Raw delta | Gzip delta | Brotli delta |",
    "| --- | ---: | ---: | ---: |",
  );
  for (const route of comparison.routes) {
    if (route.status === "unavailable") {
      lines.push(`| ${route.route} | ${route.message} | — | — |`);
      continue;
    }
    lines.push(`| ${route.route} | ${deltaText(route.raw)} | ${deltaText(route.gzip)} | ${deltaText(route.brotli)} |`);
    if (route.experimentalWarning) {
      lines.push("", `⚠️ ${route.route}: experimental warning only — gzip increased by more than 10 KiB and 5%. This does not block merging.`, "");
    }
  }
  lines.push("", "No byte-size threshold is a release gate. Investigate material increases and preserve mobile join performance.", "");
  return lines.join("\n");
}

function parseArgs(argv) {
  const options = { routes: [], includeModules: false };
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    const next = () => {
      index += 1;
      if (index >= argv.length) throw new Error(`Missing value after ${argument}`);
      return argv[index];
    };
    if (argument === "--route") options.routes.push(next());
    else if (argument === "--repo-root") options.repoRoot = next();
    else if (argument === "--build-dir") options.buildDir = next();
    else if (argument === "--output") options.output = next();
    else if (argument === "--summary") options.summary = next();
    else if (argument === "--baseline") options.baseline = next();
    else if (argument === "--sha") options.sha = next();
    else if (argument === "--modules") options.includeModules = true;
    else if (argument === "--help") options.help = true;
    else throw new Error(`Unknown argument: ${argument}`);
  }
  return options;
}

function writeOutput(path, content) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content);
}

async function main(argv) {
  const options = parseArgs(argv);
  if (options.help) {
    console.log("Usage: node scripts/player-bundle.mjs [--route /play] [--route /host/[pin]] [--output report.json] [--summary summary.md] [--baseline base.json] [--modules]");
    return;
  }
  const repoRoot = resolve(options.repoRoot ?? process.cwd());
  const sha = options.sha ?? execFileSync("git", ["rev-parse", "HEAD"], { cwd: repoRoot, encoding: "utf8" }).trim();
  const report = collectBundleReport({
    repoRoot,
    buildDir: options.buildDir ? resolve(repoRoot, options.buildDir) : undefined,
    routes: options.routes.length > 0 ? options.routes : ["/play"],
    sha,
    includeModules: options.includeModules,
  });
  let baseline = null;
  let baselineError = null;
  if (options.baseline) {
    const baselinePath = resolve(repoRoot, options.baseline);
    if (existsSync(baselinePath)) {
      try {
        baseline = readJson(baselinePath, "Baseline report");
      } catch (error) {
        baselineError = error instanceof Error ? error.message : String(error);
      }
    }
  }
  const comparison = compareBundleReports(report, baseline);
  if (baselineError) {
    comparison.status = "unavailable";
    comparison.message = `Reference unavailable: ${baselineError}`;
    comparison.routes = [];
    comparison.warnings = [];
  }
  const summary = formatBundleSummary(report, comparison);
  if (options.output) writeOutput(resolve(repoRoot, options.output), `${JSON.stringify(report, null, 2)}\n`);
  if (options.summary) writeOutput(resolve(repoRoot, options.summary), summary);
  console.log(summary);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(`Player bundle collection failed: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  });
}

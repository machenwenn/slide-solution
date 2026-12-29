import { execFileSync } from "node:child_process";
import { cpus, totalmem, platform, release } from "node:os";

/**
 * Builds the benchmark protocol descriptor from injectable config.
 * Pure function — testable without side effects.
 */
export function buildProtocol(config) {
  return {
    warmups: config.warmups,
    repetitions: config.repetitions,
    timing: "Playwright wall time plus two requestAnimationFrame callbacks; includes automation overhead",
    frames: "Actual requestAnimationFrame intervals during one five-second pointer drag per scenario",
    history: "Undo and Redo are timed separately; a restoring Undo returns to the initial state and is not sampled",
    saveStabilization: "Two requestAnimationFrame callbacks after each save response, outside action timings",
    documentVerification: config.verifyDocument ? "decks.get deep comparison after every commit and restoring Undo" : "not enabled",
    visual: "Maximum absolute target/object x, y, width, or height difference in CSS pixels",
    writes: "tRPC decks.updateSlide request count and POST body bytes; media requests counted separately",
    mediaReadPacing: `Sliding client budget of ${config.mediaReadLimit} reads per 60000 ms; reserves capacity before timed loads; any in-load wait or HTTP 429 invalidates the run`,
    mediaAccounting: "Every asset and library request event, including HEAD, must pass through the shared budget; unrouted events and HTTP 429 invalidate the run",
    stressScope: "server-ssr-only",
  };
}

/**
 * Collects environment metadata for benchmark reports.
 * Takes git runner and pnpm runner as injectable dependencies for testability.
 */
export function buildEnvironment(config, browserVersion, deps = {}) {
  const git = deps.git ?? ((args) => execFileSync("git", args, { encoding: "utf8" }).trim());
  const pnpmVersion = deps.pnpmVersion ?? (() => execFileSync("pnpm", ["--version"], { encoding: "utf8" }).trim());
  const processor = cpus()[0];
  return {
    sha: config.buildSha ?? git(["rev-parse", "HEAD"]),
    branch: config.buildBranch ?? git(["branch", "--show-current"]),
    harnessSha: git(["rev-parse", "HEAD"]),
    harnessBranch: git(["branch", "--show-current"]),
    platform: `${platform()} ${release()}`,
    node: process.version,
    pnpm: pnpmVersion(),
    browser: `Chromium ${browserVersion}`,
    cpu: processor?.model ?? "unknown",
    cores: cpus().length,
    memoryBytes: totalmem(),
    viewport: { width: config.viewport[0], height: config.viewport[1], deviceScaleFactor: config.density },
    rendering: "headless production build; default Chromium graphics; no CPU throttling",
    power: "unknown in sandbox",
    cache: "cold first context load; warm reloads in the same context",
    input: config.mobileViewport ? "mobile viewport emulation with mouse and localized taps; not physical touch hardware" : "desktop mouse emulation; not a physical device",
  };
}

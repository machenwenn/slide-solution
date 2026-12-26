import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";

export function summarizeReport(report) {
  const summary = { total: 0, passed: 0, failed: 0, skipped: 0, failures: [] };
  const walk = (suites) => {
    for (const suite of suites ?? []) {
      for (const spec of suite.specs ?? []) {
        for (const test of spec.tests ?? []) {
          summary.total += 1;
          if (test.status === "skipped") {
            summary.skipped += 1;
          } else if (spec.ok) {
            summary.passed += 1;
          } else {
            summary.failed += 1;
            const resultError = test.results?.flatMap((result) => result.error ? [result.error] : [])[0];
            summary.failures.push({
              file: spec.file ?? suite.file ?? "unknown",
              title: spec.title,
              project: test.projectName ?? test.projectId ?? "unknown",
              status: test.status ?? "unknown",
              error: resultError?.message?.split("\n")[0] ?? null,
            });
          }
        }
      }
      walk(suite.suites);
    }
  };
  walk(report.suites);
  return summary;
}

export function hasBlockingResult(summary) {
  return summary.total === 0 || summary.failed > 0;
}

export function formatSummary(summary) {
  const lines = [
    "## E2E merged report",
    "",
    "| Total | Passed | Failed | Skipped |",
    "| ---: | ---: | ---: | ---: |",
    `| ${summary.total} | ${summary.passed} | ${summary.failed} | ${summary.skipped} |`,
    "",
    "Each test/project is counted once after retries.",
    "",
  ];
  if (summary.failures.length === 0) {
    lines.push("No unexpected test failure was reported.", "");
    return lines.join("\n");
  }
  lines.push("### Failures", "");
  for (const failure of summary.failures) {
    lines.push(`- \`${failure.file}\` — ${failure.title} [${failure.project}] (${failure.status})${failure.error ? `: ${failure.error}` : ""}`);
  }
  lines.push("");
  return lines.join("\n");
}

function main(argv) {
  const options = {};
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === "--fail-on-error") {
      options.failOnError = true;
      continue;
    }
    const value = argv[index + 1];
    if (!value) throw new Error(`Missing value after ${argument}`);
    if (argument === "--input") options.input = value;
    else if (argument === "--output") options.output = value;
    else throw new Error(`Unknown argument: ${argument}`);
    index += 1;
  }
  if (!options.input || !options.output) {
    throw new Error("Usage: node scripts/playwright-summary.mjs --input results.json --output summary.md [--fail-on-error]");
  }
  const report = JSON.parse(readFileSync(options.input, "utf8"));
  const summary = summarizeReport(report);
  const markdown = formatSummary(summary);
  const output = resolve(options.output);
  mkdirSync(dirname(output), { recursive: true });
  writeFileSync(output, markdown);
  console.log(markdown);
  if (options.failOnError && hasBlockingResult(summary)) {
    process.exitCode = 1;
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

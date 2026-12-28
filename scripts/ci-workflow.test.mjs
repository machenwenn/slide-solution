import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import test from "node:test";
import YAML from "yaml";

const workflow = YAML.parse(readFileSync(resolve(import.meta.dirname, "../.github/workflows/ci.yml"), "utf8"));
const stepNamed = (job, name) => job.steps.find((step) => step.name === name);

test("E2E uses three isolated shards without fail-fast or worktrees", () => {
  const e2e = workflow.jobs.e2e;
  assert.equal(e2e.strategy["fail-fast"], false);
  assert.deepEqual(e2e.strategy.matrix.shard, [1, 2, 3]);
  assert.match(e2e.env.DATABASE_URL, /slide_solution_shard_\$\{\{ matrix\.shard \}\}/);
  assert.match(e2e.env.REDIS_URL, /6379\/\$\{\{ matrix\.shard \}\}/);
  assert.match(e2e.env.MEDIA_STORAGE_DIR, /e2e-media-\$\{\{ matrix\.shard \}\}/);
  assert.equal(e2e.env.CONTENT_WRITES_ENABLED, "true");
  assert.equal(workflow.jobs.integration.env.CONTENT_WRITES_ENABLED, "true");
  assert.match(stepNamed(e2e, "Run E2E shard").run, /--shard=\$\{\{ matrix\.shard \}\}\/3 --workers=1/);
  assert.equal(stepNamed(e2e, "Upload Playwright blob report").with.name, "playwright-blob-${{ matrix.shard }}");
  assert.ok(!JSON.stringify(e2e).includes("git worktree"));
});

test("content migration inventory proves its read-only CLI on empty PostgreSQL", () => {
  const step = stepNamed(workflow.jobs.integration, "Content migration inventory on an empty database");
  assert.match(step.run, /tsx scripts\/inspect-content-migration\.mjs --dry-run/);
  assert.doesNotMatch(step.run, /--apply|--write/);
});

test("content migration writer proves resumable apply only on a disposable database", () => {
  const step = stepNamed(workflow.jobs.integration, "Content migration writer smoke test (disposable database)");
  assert.equal(step.env.CONTENT_MIGRATION_DISPOSABLE, "true");
  assert.equal(step.env.CONTENT_MIGRATION_DATABASE_CONFIRMATION, "slide_solution_content_migration");
  assert.equal(step.env.CONTENT_MIGRATION_RESTORE_DISPOSABLE, "true");
  assert.match(step.run, /createdb -h localhost -U postgres slide_solution_content_migration/);
  assert.match(step.run, /createdb -h localhost -U postgres slide_solution_content_restore/);
  assert.match(step.run, /prisma migrate deploy/);
  assert.match(step.run, /trap 'dropdb --if-exists --force/);
  assert.match(step.run, /smoke-content-migration\.mjs/);
  assert.match(step.run, /smoke-content-migration-concurrency\.mjs/);
  assert.match(step.run, /smoke-content-migration-restore\.mjs/);
});

test("merge downloads every blob, verifies the union and fails closed", () => {
  const merge = workflow.jobs.e2e_merge;
  assert.deepEqual(merge.needs, ["changes", "e2e"]);
  assert.match(merge.if, /always\(\)/);
  assert.ok(stepNamed(merge, "Download every shard blob"));
  assert.ok(stepNamed(merge, "Verify the full test ID union"));
  assert.match(stepNamed(merge, "Merge shard reports with the locked Playwright version").run, /merge-reports/);
  const gate = stepNamed(merge, "Require every E2E shard and a merged report");
  assert.equal(gate.if, "always()");
  assert.match(gate.run, /E2E_RESULT.*success/);
  assert.match(gate.run, /-eq 3/);
  assert.match(gate.run, /--merged=artifacts\/merged\/results\.json/);
  assert.match(gate.run, /--fail-on-error/);
});

test("deploy requires explicit successful results and only legitimate path skips", () => {
  const deploy = workflow.jobs.deploy;
  assert.deepEqual(deploy.needs, ["naming", "changes", "check", "integration", "e2e", "e2e_merge", "load-test"]);
  for (const required of ["always()", "needs.naming.result == 'success'", "needs.changes.result == 'success'", "needs.check.result == 'success'", "needs.integration.result == 'success'", "needs.e2e_merge.result"]) {
    assert.ok(deploy.if.includes(required), required);
  }
  assert.match(deploy.if, /needs\['load-test'\]\.result/);
  assert.match(deploy.if, /needs\.changes\.outputs\.app != 'true'/);
});

test("semantic naming checks the exact head, new changes, and branch name", () => {
  const naming = workflow.jobs.naming;
  const checkout = naming.steps.find((step) => step.uses?.startsWith("actions/checkout@"));
  assert.equal(checkout.with["fetch-depth"], 0);
  assert.match(checkout.with.ref, /pull_request\.head\.sha/);
  const gate = stepNamed(naming, "Check semantic naming");
  assert.match(gate.run, /git fetch --no-tags origin "\$BASE_SHA" "\$HEAD_SHA"/);
  assert.match(gate.run, /check-semantic-naming\.mjs --base "\$BASE_SHA" --head "\$HEAD_SHA" --branch "\$HEAD_REF"/);
  assert.match(gate.env.BASE_SHA, /pull_request\.base\.sha/);
  assert.match(gate.env.HEAD_REF, /pull_request\.head\.ref/);

  const artifacts = stepNamed(naming, "Check generated artifacts");
  assert.match(artifacts.run, /check-generated-artifacts\.mjs --base "\$BASE_SHA" --head "\$HEAD_SHA"/);
  assert.equal(artifacts.env.BASE_SHA, gate.env.BASE_SHA);
  assert.equal(artifacts.env.HEAD_SHA, gate.env.HEAD_SHA);
  assert.match(artifacts.run, /::warning::No base SHA is available/);
  assert.match(artifacts.run, /--base origin\/dev --head HEAD locally/);
});

test("cumulative PR filter verification and independent bundle reporting remain present", () => {
  assert.ok(stepNamed(workflow.jobs.changes, "Read cumulative PR files"));
  assert.ok(stepNamed(workflow.jobs.changes, "Verify path filter against the cumulative PR diff"));
  assert.ok(stepNamed(workflow.jobs.check, "Measure player bundle on long-lived branches"));
  assert.ok(stepNamed(workflow.jobs.check, "Compare player bundle with the exact PR base"));
  assert.equal(workflow.permissions["pull-requests"], "read");
  assert.equal(workflow.permissions.actions, "read");
});

test("evidence uploads separate successful review captures from failure diagnostics", () => {
  const e2e = workflow.jobs.e2e;
  const review = stepNamed(e2e, "Upload explicit review captures");
  const failures = stepNamed(e2e, "Upload Playwright failure artifacts");
  const blob = stepNamed(e2e, "Upload Playwright blob report");
  assert.equal(review.if, "success()");
  assert.match(review.with.path, /test-results\/content-graphic-acceptance\//);
  assert.match(review.with.path, /test-results\/content-graphic-collective-selection\//);
  assert.equal(review.with["retention-days"], 14);
  assert.equal(failures.if, "failure()");
  assert.equal(failures.with["retention-days"], 14);
  assert.equal(blob.if, "always()");
  assert.equal(blob.with["if-no-files-found"], "error");
  assert.equal(blob.with["retention-days"], 14);

  const merged = stepNamed(workflow.jobs.e2e_merge, "Upload merged report and failure artifacts");
  assert.equal(merged.with["if-no-files-found"], "error");
  assert.equal(merged.with["retention-days"], 14);
  const bundle = stepNamed(workflow.jobs.check, "Upload player bundle report");
  assert.equal(bundle.with["retention-days"], 30);
  assert.match(bundle.with.path, /artifacts\/player-bundle\/report\.json/);
  assert.match(bundle.with.path, /artifacts\/player-bundle\/summary\.md/);
});

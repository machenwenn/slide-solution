# CI reliability and parallel E2E

## Current verified status

Local candidate production code `afb7564836b11b3e80b4d21ce46104dfe290b326`, based on `dev` at `8c4c63511334321eeeceb610f2aa690d21418a06`, passed:

- 37 script, 325 shared-package, and 455 web-application tests.
- Typecheck, lint, locale freshness, external-call audit, and production build.
- All 23 migrations on an empty PostgreSQL database, zero schema drift, and 37 real V2 media smoke checks.
- Two targeted Chromium specs against the exact-code production build.
- Playwright list/shard verification: 178 test/project cases, distributed 60/59/59. This is a list-only count, not a claim that all 178 browsers ran locally.

GitHub Actions and deployment results for this candidate are pending; no CI, production, or VPS success is claimed here. See [the candidate acceptance report](acceptance/graphic-v2-media-history-afb7564.md) for raw local evidence.

The last previously recorded GitHub `dev` baseline was `265cdaea65c021bc6e0ba0259776e082693eb634`, which passed [run 51948868053](https://github.com/machenwenn/slide-solution/actions/runs/51948868053), including all three E2E shards, the merged report, load tests, and deployment. That historical run recorded 311 shared, 424 web, and 172 Playwright tests (58/57/57). It is not evidence for the candidate above. Current counts and reproduction commands are maintained here rather than copied into feature-specific acceptance reports.

## Cumulative path filter

The `changes` job keeps the pinned `dorny/paths-filter` action. On a pull request
it also reads **every** changed file through the paginated GitHub Pull Requests
API, then `scripts/ci-path-filter.mjs` independently evaluates the same patterns
and compares the result with the action output. This detects a last-commit-only
filter: an application edit followed by a documentation commit still enables
E2E and load tests.

Synthetic tests cover a documentation-only PR, an application PR followed by a
documentation commit, workflow-only changes, `playwright.config.ts`, E2E files,
packages, Prisma and dependency files. Documentation-only and workflow-only
changes remain excluded from the heavy jobs. The documentation-only behavior
was also observed on the merged CI-convention change in run
[51947222072](https://github.com/machenwenn/slide-solution/actions/runs/51947222072),
where `e2e`, `e2e_merge`, `load-test`, and `deploy` skipped legitimately. The
bundle report has its own artifact and does not substitute for any E2E or load
check.

## Shard isolation

`e2e` is a three-job matrix with `fail-fast: false`. Every shard receives a clean
runner and checkout, its own install and production build, and no git worktree or
shared generated directory. Isolation includes:

- PostgreSQL database `slide_solution_shard_{1,2,3}` and migrations;
- Redis logical DB `{1,2,3}`;
- media directory `/tmp/slide-solution-e2e-media-{1,2,3}`;
- a fresh idempotent seed and independent test output/artifacts;
- one Playwright worker per CI shard (`--workers=1`).

Local runs default to `workers=2` and `fullyParallel: true`. Existing fixtures
use unique accounts, decks and media UUIDs; no serial test group or cross-file
deck dependency was found. The seeded QA account is read-only in auth tests.
The test-only auth budget is 1000 so independent fixtures do not inherit the
production per-IP limit of 10; production configuration is unchanged.

`scripts/verify-e2e-shards.mjs` lists the full suite and every shard using
`spec.id + projectId`. It fails on an omission, unexpected test or duplicate.
The candidate local list contains 178 test/project cases, distributed 60/59/59;
the previously linked GitHub baseline contained 172, distributed 58/57/57. These
are list-only checks and do not by themselves claim that browsers ran; execution
evidence must come from the identified local or GitHub run.

## Reports and failure gate

Each shard uploads `playwright-blob-{1,2,3}` and its failure artifacts, even
when its test step fails. `e2e_merge` runs with `always()` when app files changed:

1. `scripts/download-e2e-blobs.mjs` requires exactly one active artifact per
   shard, downloads it with the authenticated `gh` CLI and extracts the inner
   Playwright blob from the GitHub artifact ZIP;
2. the shard test-ID union is verified again;
3. `playwright merge-reports` uses the exact lockfile installation and produces
   GitHub, list, JSON and HTML reports;
4. `scripts/playwright-summary.mjs` writes one summary, counting each
   test/project once after retries and preserving failure titles;
5. the final gate fails if the matrix result is not successful, a blob is
   missing, the merged JSON is absent, its test IDs differ from the full suite,
   the report contains no test, or any unexpected test failed. The explicit
   report check is required because `playwright merge-reports` can exit zero
   despite a failed test.

A failed or missing shard therefore cannot produce a successful global result.
Legitimately skipped tests remain visible in the summary and do not change the
existing success behavior. Load tests and integration smoke tests remain
separate required controls; they are not E2E substitutes.

A local synthetic two-shard recipe using the same `testDir` produced one pass
and one controlled failure. GitHub-style outer artifact ZIPs were extracted to
their inner blobs. Playwright merged both reports and exited zero; the JSON
summary counted 2 total, 1 passed, 1 failed and 0 skipped, preserved
`controlled failure`, and `--fail-on-error` exited 1. This checks report merging
and the explicit gate only, not GitHub matrix, artifact or cancellation behavior.

## Deployment condition

`deploy` names `changes`, `check`, `integration`, `e2e`, `e2e_merge` and
`load-test` explicitly. `changes`, `check` and `integration` must succeed. E2E,
its merge and load-test must succeed, or be skipped **only** when the cumulative
filter reports no app change. Failure, cancellation or a missing required
report blocks deployment. No deployment secret or deploy trigger was changed.

## Timing and rollout evaluation

Three clean builds are intentional: their repeated install/build cost must be
measured rather than hidden. No E2E speedup is claimed. Before retaining three
shards, compare ten similar runs on the previous and new workflows: median wall
time, slowest shard, billed minutes, flake rate and total test count. Return to
two shards or one if the additional cost is not justified.

## Remaining verification

Real GitHub execution is now established by the runs linked above. The following
controlled or comparative evidence remains outstanding:

- a controlled failure in one GitHub-hosted shard, plus missing-artifact and
  cancellation recipes, proving the merged report and global status fail closed;
- confirmation on a future bundle-changing run that the bundle artifact remains
  independent of the E2E and load checks;
- the ten-run timing comparison above;
- cold-browser and mobile measurements described in `player-bundle.md`.

Local synthetic tests and Playwright's `--list` remain useful for fast feedback,
but they do not replace real PostgreSQL, Redis, browser E2E or GitHub Actions
execution.

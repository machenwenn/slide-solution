# Testing and evidence

Use this guide to run, reproduce, and retain verification evidence. [CI reliability](ci.md) owns shard isolation, merged-report gates, and deployment conditions. [Acceptance coverage](acceptance.md) records historical results without presenting them as current CI status.

## Test levels

| Level | Command | Scope |
| --- | --- | --- |
| Script tests | `pnpm test:scripts` | Node tests for CI, artifact, bundle, import-boundary, and report scripts. |
| Unit tests | `pnpm test` | Script tests plus every workspace Vitest suite. |
| Static checks | `pnpm typecheck && pnpm lint && pnpm i18n:check` | Strict types, lint, and locale generated-file freshness. |
| Integration | `pnpm exec prisma migrate deploy` followed by the relevant `scripts/smoke-*.mjs` command | Real PostgreSQL, filesystem, realtime, media, and authorization behavior. Redis is used when the scenario requires it. |
| Browser E2E | `pnpm e2e` | Playwright against the configured application origin. CI runs three isolated shards and merges their blobs. |
| Visual regression | `pnpm exec playwright test e2e/visual/visual.spec.ts` | Automatic comparison with the reviewed snapshots in `e2e/visual/visual.spec.ts-snapshots/`. |
| Performance | See [Performance references](performance.md) | Reproducible bundle, editor, media, and load measurements; not production SLAs. |

## Prerequisites and test data

- Use Node.js 24, pnpm 12, and a disposable migrated PostgreSQL database. Never point a smoke, benchmark, or E2E command at production.
- Install the locked dependencies with `pnpm install --frozen-lockfile`, generate Prisma Client with `pnpm db:generate`, and install Chromium with `pnpm e2e:install` when needed.
- Graphic and media scenarios require their documented feature flags and an absolute isolated `MEDIA_STORAGE_DIR`. CI supplies synthetic values only.
- Fixtures use synthetic accounts, decks, slides, and media UUIDs. The seeded QA account is read-only in auth tests. Do not upload real user media, credentials, cookies, authentication state, or personal data as evidence.

## Reproduce a failure

1. Check out the exact reported SHA and record the base SHA, Node/pnpm versions, operating system, browser version, and relevant feature flags.
2. Start from a clean install and disposable database:

   ```bash
   pnpm install --frozen-lockfile
   pnpm db:generate
   pnpm exec prisma migrate deploy
   pnpm build
   ```

3. Start the production server on loopback, then run the smallest failing suite:

   ```bash
   E2E_NO_WEBSERVER=1 E2E_BASE_URL=http://127.0.0.1:3001 \
     pnpm exec playwright test path/to/example.spec.ts --project=chromium --workers=1
   ```

4. For a CI shard failure, reproduce the same `--shard=<n>/3 --workers=1` selection. Use `scripts/ci/e2e/verify-e2e-shards.mjs` to check test-ID coverage; a list-only result is not browser execution evidence.
5. Compare with the exact base only when the same protocol and environment are available. Do not replace an unavailable baseline with zero or an unrelated branch.

## Media integration reproduction

Use an empty disposable database and explicit local connection string. The following commands apply every migration, check schema drift, and exercise the real media services and frozen V2 relations:

```bash
pnpm exec prisma migrate status
pnpm exec prisma migrate diff --from-url "$DATABASE_URL" --to-schema-datamodel prisma/schema.prisma --exit-code
pnpm exec tsx scripts/smoke/media/smoke-media.mjs
node --import tsx scripts/smoke/media/smoke-graphic-v2-media.mjs
```

The historical migration fixture also verified owner backfill, title/note preservation, orphan preservation, provenance clearing after deck deletion, and protected frozen-session references. Its conclusion is indexed in [Acceptance coverage](acceptance.md); do not claim that the current smoke recreates that old-schema fixture unless the fixture is explicitly rebuilt. Coordinated derivative restoration has a separate command and requires distinct source/target databases and storage roots, plus `pg_dump`, `pg_restore`, and `tar`.

## Content migration inventory reproduction

Run the synthetic classification, privacy, and CLI checks without a database:

```bash
pnpm --filter @slide-solution/web exec vitest run src/server/content-migration-inventory.test.ts
node --test scripts/content-migration-inventory.test.mjs scripts/ci/checks/ci-workflow.test.mjs
```

To prove the Prisma reads against PostgreSQL, use only an empty disposable database with an explicit local connection string:

```bash
pnpm exec prisma migrate deploy
pnpm exec tsx scripts/inspect-content-migration.mjs --dry-run
```

An empty database reports `GO` with zero counts. Any inventory exception or conflict reports `NO-GO` and exits with status 2. The command has no apply or write mode, prints no user content or private media locator, and must never be pointed at production. CI runs this PostgreSQL check on an empty migrated database; synthetic fixtures own the non-empty classification evidence. See [Content graphic integration](content-graphic-integration.md#read-only-migration-inventory) for the report contract and its limits.

## Bounded migration writer reproduction

Run the CLI safety tests without a database:

```bash
pnpm --filter @slide-solution/web exec vitest run src/server/content-migration-verification.test.ts
node --test scripts/content-migration-restore-sql.test.mjs \
  scripts/content-migration-writer.test.mjs scripts/ci/checks/ci-workflow.test.mjs
```

The writer smokes require dedicated, explicitly disposable, empty PostgreSQL databases; never reuse the integration database that contains other smoke fixtures. Create separate source and restore databases, migrate only the source, and confirm both exact names. The commands create and remove synthetic owner, deck, slide, media, and frozen-session rows, exercise the real apply CLI in bounded batches, then prove a coordinated restore without apply:

```bash
export PGPASSWORD=postgres
createdb -h localhost -U postgres slide_solution_content_migration
createdb -h localhost -U postgres slide_solution_content_restore
export DATABASE_URL=postgresql://postgres:postgres@localhost:5432/slide_solution_content_migration
export SOURCE_DATABASE_URL="$DATABASE_URL"
export RESTORE_DATABASE_URL=postgresql://postgres:postgres@localhost:5432/slide_solution_content_restore
export SOURCE_DATABASE_CONFIRMATION=slide_solution_content_migration
export RESTORE_DATABASE_CONFIRMATION=slide_solution_content_restore
export SOURCE_MEDIA_STORAGE_DIR=/tmp/slide-solution-content-restore-source
export RESTORE_MEDIA_STORAGE_DIR=/tmp/slide-solution-content-restore-target
pnpm exec prisma migrate deploy
CONTENT_MIGRATION_DISPOSABLE=true \
CONTENT_MIGRATION_DATABASE_CONFIRMATION=slide_solution_content_migration \
node --import tsx scripts/smoke-content-migration.mjs
CONTENT_MIGRATION_DISPOSABLE=true \
CONTENT_MIGRATION_DATABASE_CONFIRMATION=slide_solution_content_migration \
node --import tsx scripts/smoke-content-migration-concurrency.mjs
CONTENT_MIGRATION_RESTORE_DISPOSABLE=true \
node --import tsx scripts/smoke-content-migration-restore.mjs
```

Drop both dedicated databases afterward. Never set `CONTENT_MIGRATION_DISPOSABLE=true` or `CONTENT_MIGRATION_RESTORE_DISPOSABLE=true` for a production or shared database or storage root. The apply and concurrency smokes prove blocked and wrong-database refusal, cursor resume, idempotent replay, relation creation, and preservation of notes, positions, deck data, and frozen snapshots. Two decks share one synthetic media row: one slide migrates from V1 while an existing V2 slide in the other deck retains its pre-existing relation. Full owner snapshots are compared before apply and after replay with semantic SHA-256 fingerprints for normalized data, versions, aliases, durations, notes, positions, decks, relations, media metadata, import reservations, per-owner quotas, sessions, and frozen rows. The report exposes only counts and technical mismatch categories, never source values or hashes. The expected healthy result is two migrations, four current documents after replay, two slide relations, three unchanged frozen rows, and `GO`. The concurrency smoke then forces a non-retryable relation-insert rollback, a committed concurrent note edit, and two simultaneous writers. It verifies complete rollback, preservation of the edited note and version, at most three attempts limited to serialization/deadlock codes, exactly one migration per document, and no duplicate relations.

The restore smoke uses the second empty database and distinct absolute storage parents. A custom `pg_dump` and `tar` archive share one backup ID and SHA-256 manifest. `pg_restore` emits plain SQL, a tested helper removes only the exact PostgreSQL 17 `transaction_timeout` header setting for PostgreSQL 16 compatibility, and `psql` stops on every error. Without apply, the proof verifies migration status, three current V2 documents, two shared-media relations, two frozen rows and one frozen relation, media plus reserved-byte quotas, manifest and generated-byte identity, semantic snapshot equality, and a final `GO` inventory. Apply and concurrency read no media bytes; restore reads only generated synthetic bytes. CI creates and migrates the source, creates the target, and drops both with an EXIT trap. This synthetic restore is not evidence for a production backup or restore. Operational apply and rollback requirements are owned by [Content graphic integration](content-graphic-integration.md#bounded-migration-execution) and [Media storage](media-storage.md).

## Content retirement inventory reproduction

Run the read-only marker inventory and its regression tests without a database:

```bash
node --test scripts/content-retirement-inventory.test.mjs
pnpm exec tsx scripts/inspect-content-retirement.mjs --dry-run
```

The command scans production TypeScript and locale sources, excludes tests and generated locale output, and prints only technical file paths and marker counts. It refuses write modes and never authorizes retirement. Regression tests require zero active classic-conversion, conversion-Undo, and conversion-control markers while proving that historical readers, structural restoration, frozen sessions, and the independent `PresentationDocumentV1` envelope remain. Marker counts do not prove complete consumer removal; import review and the full CI suites remain required. See [Content graphic integration](content-graphic-integration.md#content-retirement-inventory) for the current report and preserved boundaries.

## Local outputs

Generated evidence stays out of Git:

| Output | Local destination |
| --- | --- |
| Playwright traces, error context, diagnostic captures, and custom browser reports | `test-results/` |
| HTML diagnostic report | `playwright-report/` |
| Unmerged shard blobs | `blob-report/` |
| Bundle reports, downloaded baselines, merged reports, and raw benchmark output | `artifacts/` with an explicit scenario subdirectory |

These directories are ignored. Check `git status --short` before and after a run; a test or benchmark must not rewrite tracked documentation or create files beside source code. Local outputs are temporary and may be removed voluntarily.

Benchmark commands that accept `BENCH_OUTPUT` should receive an absolute path under `artifacts/`, for example `"$PWD/artifacts/editor-scale/report.json"`. The output directory must be created by the caller when the script does not create it.

## CI artifacts and retention

| Evidence | Destination and retention |
| --- | --- |
| Shard blobs required for merging | GitHub Actions, 14 days; uploaded even after success |
| Failure traces, diagnostic captures, and explicit review captures | GitHub Actions, 14 days |
| Merged Playwright report | GitHub Actions, 14 days |
| Player-bundle and raw performance reports | GitHub Actions, 30 days, subject to repository limits |
| Concise verdict, counts, SHA, and useful links | `GITHUB_STEP_SUMMARY` and the pull request |

Ordinary diagnostic captures are uploaded on failure. A successful run uploads captures only from an explicit review path. Blob uploads required for the merged report remain mandatory on success, and a missing required archive fails the gate. Test failures are never converted into success to publish a report.

`retention-days` on `actions/upload-artifact` does not change native job-log retention. The recommended native-log target is 30 days where repository administration permits it; the repository owner must verify that separate setting. This project does not change organization or repository administration settings in code review.

Uploads use explicit paths and synthetic data only. Secrets, environment files, cookies, authentication state, personal data, user media, backups, and private source maps are excluded.

## Visual references versus diagnostic captures

- Update files in `e2e/visual/visual.spec.ts-snapshots/` only through a deliberate visual-change PR, using `pnpm exec playwright test e2e/visual/visual.spec.ts --update-snapshots`. Review every changed baseline and its consumer in `e2e/visual/visual.spec.ts`.
- Ordinary screenshots, traces, videos, and error-context output are diagnostics, not new baselines. Keep them in ignored output directories or CI artifacts.
- Product images, documentation illustrations, test fixtures, and active comparison snapshots may remain tracked when they have a real consumer. Extensions alone never determine whether a file is generated evidence.

## Generated-artifact guard

Run the same cumulative check as CI before opening a PR:

```sh
git fetch origin dev
node scripts/check-generated-artifacts.mjs --base origin/dev --head HEAD
node --test scripts/check-generated-artifacts.test.mjs
```

The guard examines added, copied, modified, and renamed destination paths, including documentation-only diffs. It blocks generated reports, traces, raw proofs, retired acceptance directories, and SHA-labelled reports while allowing deletions, tests, fixtures, product assets, canonical guides, and active visual baselines. An unavailable base fails visibly. A manual workflow without a base prints a visible documented skip; it never treats an empty comparison as a successful check.

`scripts/generated-artifacts.config.json` is intentionally empty by default. A reviewed exception must contain an exact repository-relative `path` with no wildcards, plus `reason`, `consumer`, and `removalCondition`. Ambiguous files outside certain rules produce warnings rather than automatic approval of a new reporting convention.

## Pull-request evidence

Summarize verification in the PR rather than adding a tracked report for each feature or commit. Include the tested head SHA, base SHA, commands, results, limitations, and relevant workflow links. Update the canonical guide when behavior changes. Any exceptional tracked evidence must document its consumer, purpose, and removal condition in the reviewed artifact policy configuration.

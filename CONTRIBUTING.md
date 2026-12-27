# Contributing to slide-solution

Follow [ADR 0007](docs/decisions/0007-branch-and-deployment-strategy.md)
for branch policy and the [documentation map](docs/README.md) for canonical
guides and acceptance evidence. Write documentation, code comments and commits
in English.

## Start a change

Use a short lowercase English description with hyphens. Choose exactly one
primary prefix from the [closed branch-prefix list](docs/decisions/0007-branch-and-deployment-strategy.md#branch-prefixes).
Do not invent a prefix; if none fits, ask the maintainers before creating the
branch. The branch prefix and commit type should normally match. The narrow
automated-session exception in [the naming guide](docs/naming.md) is the only
alternative branch form.

Start from the latest remote `dev` with a clean working tree, except for the
documented release and `hotfix/` workflows.

```sh
git fetch origin
git switch -c feat/deck-search origin/dev
# Make and stage your changes, then run the relevant checks.
git commit -m "feat: add deck search"
git push -u origin HEAD
```

Keep commits small and use Conventional Commits such as `fix: restore player score`
or `docs: explain deployments`. Open a pull request **against dev**, except for
the release and hotfix workflows below. Describe the change, how to test it and
any migration or protocol impact. Request a review, resolve discussions and
obtain one approval on the latest revision.

## Naming

Follow the [semantic naming convention](docs/naming.md) for files, branches,
commit subjects, comments, test titles, documentation and artifacts. Use
semantic English and keep external specification identifiers in designated
traceability metadata only. The CI guard checks new lines, paths, branch names
and non-merge commit subjects against the exact base. Unchanged legacy lines
remain visible to the separate cleanup instead of blocking unrelated work.

## Evidence and generated artifacts

Follow [Testing and evidence](docs/testing.md) for test reproduction, local output directories, CI retention, and visual baselines. Keep tests, active fixtures, reviewed snapshots, and canonical guides in Git. Put generated reports, traces, captures, logs, and raw measurements in ignored directories or CI artifacts. Summarize the tested SHA, commands, results, limitations, and workflow links in the PR instead of adding a tracked report for each change.

Run the cumulative generated-artifact guard and its focused tests before opening a PR:

```sh
git fetch origin dev
node scripts/check-generated-artifacts.mjs --base origin/dev --head HEAD
node --test scripts/check-generated-artifacts.test.mjs \
  scripts/check-semantic-naming.test.mjs scripts/ci-workflow.test.mjs
```

The guard examines added, copied, modified, and renamed destination paths from the exact base to the head. Deletions are allowed. A missing base fails visibly; a manual workflow without a base prints a visible skip and requires the local command above. Exceptions in `scripts/generated-artifacts.config.json` must name one exact path and document its reason, consumer, and removal condition.

## CI requirements

Open a PR to trigger [CI](.github/workflows/ci.yml). Pushing a short-lived
branch alone does not run CI. Before merging, verify the checks for the exact
head SHA and current base. Retargeting a PR or advancing its base requires
revalidation; do not rely on an earlier green run.

| Job | Required outcome |
| --- | --- |
| `naming` | Approves the branch and target, finds no opaque naming in new lines, paths or non-merge commit subjects, and blocks generated evidence in the cumulative diff. |
| `changes` | Succeeds and verifies the cumulative PR files against the path filter. |
| `check` | Prisma validation and formatting, locale freshness, types, lint, dependency audit, unit tests, external-call audit and build pass. Player-bundle measurement, exact-base comparison when compatible, and artifact upload also pass. |
| `integration` | Migrations, schema drift check, build, server health and smoke tests pass. |
| `e2e` | All three isolated Playwright shards pass when the app filter matches. |
| `e2e_merge` | Every shard blob is present, the full test-ID union matches, and the merged report passes when the app filter matches. |
| `load-test` | Single-session and multi-session load tests pass when the app filter matches. |

`naming`, `changes`, `check` and `integration` are always required. `e2e`,
`e2e_merge` and `load-test` may be skipped only when the cumulative path filter
proves that no app file changed. A failure, cancellation or missing required report blocks
deployment. See [CI reliability](docs/ci.md) for shard isolation and report
gates, and [player-bundle measurement](docs/player-bundle.md) for the
non-blocking bundle policy.

Investigate failures and rerun cancelled checks. PRs never deploy. After
merging into `dev`, check the CI result in Actions. Deployment runs only when
all required application jobs pass; documentation-only changes skip it
legitimately through the cumulative path filter. A manual `dev` deployment can
also be requested through the CI workflow's deploy input. See the
[VM runbook](docs/deployment.md) for deployment details.

## Release to production

1. Confirm the latest `dev` SHA deployed successfully to the test VM. Run
   `SMOKE_URL=https://YOUR_TEST_DOMAIN node scripts/smoke-session.mjs`.
   Review the full release diff, pending migrations and recovery plan.
2. Open a PR from `dev` to `main`. Include the tested SHA and results.
   If `dev` advances, validate the new tip again. After approval and CI,
   use **Create a merge commit**. Keep both branches.
3. Wait for push CI on `main` to pass. Copy its full commit SHA.
   Production deployment is manual. On the prepared production VM, confirm
   a recent backup and use the dedicated checkout only. The script resets
   tracked files and applies migrations.

   ```sh
   cd /srv/slide-solution
   sudo -u slide APP_DIR=/srv/slide-solution BRANCH=main \
     DEPLOY_SHA=REPLACE_WITH_TESTED_MAIN_SHA ./scripts/deploy.sh
   ```

4. If the SHA is stale, stop and verify the new release before retrying.
   Confirm the health check and run the [post-deployment checks](docs/deployment.md#6-checks-after-every-deploy).
   Record the deployed SHA and results in the release PR.

## Handle a production incident

Confirm `main` matches the deployed SHA before starting. If it has advanced,
review the pending changes with the release owner before deploying anything.

```sh
git fetch origin
git switch -c hotfix/session-reconnect origin/main
```

Add a focused fix and regression test. Push the branch and open a PR
**against main**. After review and CI, merge and follow release steps 3–4.
Immediately open a second PR from `main` to `dev`. If conflicts arise,
merge `origin/main` into a temporary branch based on `origin/dev`, resolve
them there and target `dev`. Preserve the merge history, run CI and verify
the fix on the test VM before the next promotion.

# ADR 0007 — Git branches and deployment strategy

## Status
Accepted (2026-12-26)

## Context
The web app, API and Socket.IO server ship together on a Linux VM
([ADR 0001](0001-no-docker-direct-node-deployment.md)). A release can change
both the realtime protocol and the database schema. We need to test the
combined changes on a VM before production and still be able to fix a live
incident while unrelated work is on `dev`.

## Decision
Keep two long-lived branches. Use short-lived branches for individual changes.

| Branch | Purpose | Start from | PR target | Deployment |
| --- | --- | --- | --- | --- |
| `dev` | Integration | — | `main` for release | Automatic to the test VM after successful CI, or manual workflow dispatch |
| `main` | Stable release | — | `dev` after a hotfix | Manual to production |

### Branch prefixes

Use one primary prefix per short-lived branch, followed by a short lowercase
English description with hyphens. The prefix describes the dominant purpose of
the branch, not every file it contains. Branch prefixes and commit types should
normally match. Do not invent a prefix; if none fits, ask the maintainers before
creating the branch.

| Branch | Purpose | Start from | PR target | Deployment |
| --- | --- | --- | --- | --- |
| `feat/*` | New functionality | `dev` | `dev` | None |
| `fix/*` | Routine bug fix | `dev` | `dev` | None |
| `docs/*` | Documentation only | `dev` | `dev` | None |
| `refactor/*` | Behavior-preserving code restructuring | `dev` | `dev` | None |
| `perf/*` | Performance optimization | `dev` | `dev` | None |
| `test/*` | Test-only changes | `dev` | `dev` | None |
| `ci/*` | CI workflows, runners and CI scripts | `dev` | `dev` | None |
| `chore/*` | Maintenance, dependencies or tooling not covered above | `dev` | `dev` | None |
| `build/*` | Build system or packaging changes | `dev` | `dev` | None |
| `hotfix/*` | Urgent production fix | `main` | `main` | Via `main` only |

Automated coding sessions have one narrow naming exception:
`vibe/<approved-prefix>-<slug>-<suffix>`, where `<suffix>` contains exactly six
digits. The embedded prefix must come from the table and the slug follows the
semantic naming rules. This is a delivery-branch format, not a new primary
prefix; every other `vibe/` form remains invalid.

For a mixed change, choose the dominant purpose and explain the choice in the
PR. Use `fix/` for a revert that restores correct behavior and `chore/` for
other reverts. Merge commits may retain Git's default merge message.

### Protection and merges
Protect both long-lived branches against direct pushes, force pushes and
deletion. Require a pull request, one approval from another contributor on
the latest changes, resolved conversations and successful applicable
[CI jobs](../../CONTRIBUTING.md#ci-requirements). These are proposed GitHub
rules. The workflow alone does not enforce reviews or prevent direct pushes.

Require checks on the exact head SHA and current base. Retargeting a PR or
advancing its base requires revalidation before merging. See
[CI reliability](../ci.md) for cumulative path filtering, isolated E2E shards,
merged-report gates and deployment conditions.

Use merge commits between long-lived branches to preserve shared history.
Promote the full tip of `dev` only after its test deployment and session smoke
test pass, migrations have been reviewed and the release PR meets the same
merge requirements. Repeat validation if the candidate changes. Wait for
CI on the resulting `main` commit before deploying it.

For an incident, isolate the smallest safe fix on `hotfix/*`. Apply the same
review and CI requirements, deploy from `main`, then merge `main` back into
`dev` by PR before the next release. Verify the regression on the test VM.

## Consequences
The team can choose a production window independently of integration.
A change that is unsafe to release blocks promotion until fixed or reverted
on `dev`. Manual releases require recording the deployed SHA because the tip
of `main` can move ahead of production. See the [release procedure](../../CONTRIBUTING.md#release-to-production).

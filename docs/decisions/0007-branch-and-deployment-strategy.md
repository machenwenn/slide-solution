# ADR 0007 — Git branches and deployment strategy

## Status
Proposed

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
| `dev` | Integration | — | `main` for release | Automatic to the test VM after successful CI |
| `main` | Stable release | — | `dev` after a hotfix | Manual to production |
| `feature/*` | New functionality | `dev` | `dev` | None |
| `fix/*` | Routine bug fix | `dev` | `dev` | None |
| `docs/*` | Documentation | `dev` | `dev` | None |
| `hotfix/*` | Urgent production fix | `main` | `main` | Via `main` only |

### Protection and merges
Protect both long-lived branches against direct pushes, force pushes and
deletion. Require a pull request, one approval from another contributor on
the latest changes, resolved conversations and successful applicable
[CI jobs](../../CONTRIBUTING.md#ci-requirements). These are proposed GitHub
rules. The workflow alone does not enforce reviews or prevent direct pushes.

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

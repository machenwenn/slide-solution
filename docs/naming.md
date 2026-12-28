# Semantic naming convention

Use names that describe the business or technical concept without requiring the
original specification to understand them. This applies to files, directories,
branches, commit subjects, code comments, test titles, documentation, and
measurement artifacts.

## Rules

- Use semantic English with the repository's existing casing and separator
  conventions. Prefer `player-bundle-collector-e900f2d.json` over a delivery
  label or an opaque abbreviation.
- Keep external specification identifiers only in `specs/` or
  `docs/spec-traceability.md`. Do not copy them into implementation identifiers,
  comments, test titles, branch names, or commit subjects.
- Use the approved branch prefixes and a lowercase hyphenated description from
  [ADR 0007](decisions/0007-branch-and-deployment-strategy.md#branch-prefixes).
  Single-letter, numeric-only, temporary, and specification-derived slug
  segments are not semantic names.
- An automated session branch may use `vibe/<approved-prefix>-<slug>-<suffix>`
  with exactly six digits in `<suffix>`. The embedded prefix and the complete
  semantic slug follow every rule above; the numeric session suffix is the only
  exempt segment. Other `vibe/` forms remain invalid.
- Keep Conventional Commit subjects semantic. Merge commits may retain Git's
  default message.
- Name active visual references for their content and scenario. Keep generated
  raw evidence in ignored artifact directories; do not rename it into the
  tracked tree or rewrite historical measurements.
- Do not rename legitimate Playwright `.spec.ts` files or `spec` variables,
  localized values, intentional multilingual fixtures, or answer-option labels
  A–H in `DESIGN.md`.

## CI guard

The `naming` job runs `scripts/check-semantic-naming.mjs` on pull requests and
pushes to long-lived branches. Deployment also requires this job to succeed.
The guard checks:

- added lines in the exact base-to-head diff, including comments and test
  titles;
- newly added or renamed file paths;
- the short-lived branch name and pull-request target;
- new non-merge commit subjects.

It is intentionally incremental: unchanged legacy lines do not fail a new
change. Editing an opaque line, adding a new occurrence, or introducing an
opaque path or branch does fail. Existing occurrences can therefore be removed
in a separate behavior-preserving cleanup without weakening the guard.

Localized values in locale source files and generated locale output are
exempted from prose checks; comments in locale source files remain checked.
Specification metadata paths are exempt because they are the designated
traceability location.

Run the same check locally against the current base:

```sh
git fetch origin dev
node scripts/check-semantic-naming.mjs \
  --base origin/dev \
  --head HEAD \
  --branch "$(git branch --show-current)" \
  --base-ref dev
```

Run its focused tests with:

```sh
node --test scripts/check-generated-artifacts.test.mjs \
  scripts/check-semantic-naming.test.mjs scripts/ci-workflow.test.mjs
```

The same job runs the generated-artifact guard on the exact cumulative diff;
see [Testing and evidence](testing.md#generated-artifact-guard).

Manual workflow dispatch has no base SHA, so semantic naming validates the
branch name only and the artifact guard prints a visible skip with the local
command. Pull requests and long-lived-branch pushes validate both the branch
and all new changes.

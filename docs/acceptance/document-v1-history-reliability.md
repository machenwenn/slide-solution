# Document V1 contract and Undo/Redo reliability — historical acceptance

External specification: Document V1 contract and Undo/Redo reliability
(2026-12-23). Acceptance baseline: `6b7ee41`; integrated through PR #49 into
`dev`.

> Historical evidence. Test counts, browser versions, and performance samples
> below describe the listed SHAs, not the current baseline. See
> [CI reliability](../ci.md) for current totals and status.

Each pushed SHA has its recorded CI result below; the superseded cancelled run
is distinguished from the final green runs.

## Commits and CI links

| SHA | Semantic change | CI run | Result |
|---|---|---|---|
| `e725bba` | Canonical V1 business document contract (shared module) | [run](https://github.com/machenwenn/slide-solution/actions/runs/51315084338) | green |
| `6819709` | Adapters, migrations, real usage (store, commands, preview, launch) | [run](https://github.com/machenwenn/slide-solution/actions/runs/51319463273) | green |
| `d3645cd` | Preserve user intent after a lost write response | [run](https://github.com/machenwenn/slide-solution/actions/runs/51322044887) | cancelled (superseded) |
| `dd36c52` | Type fix in the Ctrl+Z integration test (closure narrowing) | [run](https://github.com/machenwenn/slide-solution/actions/runs/51322730071) | green |
| `b3604a4` | Single coordination of async actions around undo/redo | [run](https://github.com/machenwenn/slide-solution/actions/runs/51325571989) | green |
| `b9680f1` | Idempotent structural replays (operation keys) and conflicts | [run](https://github.com/machenwenn/slide-solution/actions/runs/51330584491) | green |
| `7ad6e90` | Undo/redo a quiz together with its automatic leaderboard | [run](https://github.com/machenwenn/slide-solution/actions/runs/51336408377) | green |

`d3645cd` failed the CI `check` job (TS2349 in a test closure); the fix `dd36c52` was pushed immediately and its run is green. The cancelled run is the superseded `d3645cd` push, not a hidden failure.

## Proofs by level

### TypeScript tests

- `pnpm -r --if-present test`: 217 shared tests (17 files) + 156 web tests (11 files), all passing on `7ad6e90`.
- Contract and adapters: V1 invariants and every then-current slide type, Chinese characters, empty notes, media references, invalid orders, key-permuted equivalent objects, historical format reading, unknown-version refusal, and no save request on mount.
- Lost-response recovery: intent preservation for note, title, content and duration, manual return and Ctrl+Z, loss before/after server commit, unavailable re-read, and concurrent change.
- Async coordination and idempotent replay: stack generations, replay coordination, per-index array fields, operation keys, and conflict handling.
- Group history: remap-chain invalidation on both stacks, group invalidation, last-valid representation tracking, and silent draft recovery.

### PostgreSQL and API (`scripts/smoke-concurrency.mjs`, 68/68 checks on `7ad6e90`)

- Two tabs: same-version concurrent writes/moves/deletes/adds see exactly one success, the loser gets CONFLICT; structure token incremented exactly once.
- Simultaneous idempotency: two identical sends with the same operation key return the same ids with a single effect; a key reused with a different payload or kind is refused.
- Group rollback: a group delete with a missing second element refuses the whole operation (no partial state, no version increment); a foreign `imageId` refuses the whole restore (rights checked server-side, `Media.ownerDeckId`).
- Version coherence and snapshots: launched session snapshots stay frozen against later deck edits, restores and deletes; positions remain a collision-free `0..n-1`.
- Privacy: the idempotency registry stores only result ids and a canonical payload hash — never note contents.

### Playwright on the production build

Local run against `pnpm start` (production build, PostgreSQL + Redis): editor-draft spec 23/23; full E2E suite 122/123. The `projector-audio` lock/countdown scenario failed in the full local run and passed in isolation; this report does not prove the cause. The authoritative gate was the CI `e2e` job, green on every final SHA above.

Covered: keyboard and buttons, touch drag-and-drop (`touch-dnd.spec.ts`), reload, double-click Present, private note, immediate launch after Undo and Redo, lost responses (route interception with `route.fetch()` then `route.abort()` — the server commits, the page never sees the response), refused replays announced and retryable, group quiz + leaderboard cycles.

### Performance (same environment, production build, `scripts/perf-editor.mjs`)

Before = base `6b7ee41` (dedicated worktree, own database, same port/machine); after = `7ad6e90`. Two samples per side; single-sample differences are noise.

| Metric | Before | After (sample 1) | After (sample 2) |
|---|---|---|---|
| 100 slides: editor load | 252 ms | 221 ms | 251 ms |
| 100 slides: typing → input | 87 ms | 79 ms | 78 ms |
| 100 slides: move round-trip | 190 ms | 224 ms | 255 ms |
| 100 slides: undo round-trip | 224 ms | 205 ms | 215 ms |
| 500 slides: editor load | 354 ms | 343 ms | 374 ms |
| 500 slides: typing → input | 113 ms | 94 ms | 99 ms |
| 500 slides: move round-trip | 759 ms | 681 ms | 655 ms |
| 500 slides: undo round-trip | 770 ms | 909 ms | 779 ms |
| 500 slides: JS heap | 36 MiB | 36 MiB | 36 MiB |
| 500 slides: long tasks | 1 (50 ms) | 0 | 0 |

Two samples show no consistent regression trend, but move and Undo timings are mixed; no optimization or performance guarantee is claimed. Write-request count during a 20-keystroke burst stays at 1 (debounce preserved) on both sides.

### Non-regression

Full CI was green on every final SHA (changes, check, integration, e2e, load-test); the superseded `d3645cd` run is not counted as green. Existing session, load, scores, reconnection, privacy and projection tests all pass; `smoke-session`, `smoke-notes`, `smoke-pin-reuse`, `smoke-roster` pass locally (the only local failure is the rate-limit self-check in `smoke-session`, an artifact of the local `AUTH_RATE_LIMIT_MAX=100` server setting; CI runs it with the default limit and it passes there).

## Visual proof — quiz + leaderboard cycle

Production build, chromium 1440×900. Panel rows after each gesture:

1. ![Added](quiz-leaderboard-1-added.png) — after adding a Multiple Choice quiz: `Content`, `Multiple Choice`, `Leaderboard` (the automatic leaderboard is created in the same transaction).
2. ![Undone](quiz-leaderboard-2-undone.png) — after Ctrl+Z: `Content` only (the group delete removed exactly the two created objects).
3. ![Redone](quiz-leaderboard-3-redone.png) — after Ctrl+Shift+Z: `Content`, `Multiple Choice`, `Leaderboard` (the group restore re-created both, in order, with remapped identities).

## Commands used for historical local verification

```bash
pnpm lint
pnpm -r --if-present typecheck
pnpm -r --if-present test
SESSION_SECRET=... DATABASE_URL=... pnpm --filter @slide-solution/web build
# production server on :3001 (PostgreSQL + Redis), then:
E2E_NO_WEBSERVER=1 E2E_BASE_URL=http://localhost:3001 pnpm exec playwright test e2e --project=chromium
SMOKE_URL=http://localhost:3001 DATABASE_URL=... node scripts/smoke-concurrency.mjs   # 68/68
SMOKE_URL=http://localhost:3001 DATABASE_URL=... node scripts/smoke-session.mjs
SMOKE_URL=http://localhost:3001 DATABASE_URL=... node scripts/smoke-notes.mjs          # 17/17
SMOKE_URL=http://localhost:3001 DATABASE_URL=... node scripts/smoke-pin-reuse.mjs     # 32/32
SMOKE_URL=http://localhost:3001 DATABASE_URL=... node scripts/smoke-roster.mjs         # 35/35
SMOKE_URL=http://localhost:3001 DATABASE_URL=... node scripts/perf-editor.mjs          # 10/10, before/after
DATABASE_URL=... pnpm exec prisma migrate deploy   # 20261223030000_structural_operation_registry applied
```

## Migrations

- `20261223030000_structural_operation_registry` (introduced by `b9680f1` in PR #49): additive idempotency registry — one table + two indexes, no existing table altered. Rollback = drop the table only; all presentation data is preserved. Retention: rows older than 24 h are purged opportunistically on the next structural operation; an expired key simply behaves as a new key.
- No other migration was introduced by PR #49 (`20261223020000_deck_structure_version` belongs to the earlier PR #47 era, already on `dev`).

## Remaining limits (outside this acceptance scope)

- History after a full reload: the undo/redo stacks restart empty; persisted ids initialize identities.
- Live collaboration, graphics engine, media import, visual redesign, quiz rule changes: out of scope.
- The idempotency registry keeps results for 24 h; a retry after expiry re-executes (documented behavior).
- A group operation whose member was deleted elsewhere is refused (all-or-nothing) and announced; the user resolves it explicitly (reload/resync) rather than the app guessing.
- Performance numbers are single-machine samples (two per side); they show no regression trend but are not a benchmark.

## Tests not executed (distinctly)

- `scripts/load-test.mjs` and `scripts/load-test-multisession.mjs` were not run locally (heavy); they run in CI (`load-test` job, green on every SHA).
- `scripts/perf-editor.mjs` was run locally only (reported above); CI does not gate on it.
- No VPS intervention was performed.

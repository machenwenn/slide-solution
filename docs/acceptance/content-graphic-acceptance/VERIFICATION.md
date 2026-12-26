# Integrated content graphics — historical acceptance

## Scope and evidence base

- Starting base: `57ae11648294ce494262a1bb123bd72e2640be1b`, after the structured-model, media-service, and gesture prerequisites merged.
- Last fully green functional prerequisite: `01a155f6968e03f1988d2b2416a90c42039ca2e9`, CI `51447137878` (148/148 E2E tests).
- This acceptance also covers the responsive renderer correction in the final commit: layout measurement now uses `clientWidth`/`clientHeight`, avoiding a second scale inside the already transformed `SlideStage`.
- Responsive-correction acceptance SHA: `38dfef76f48c47aac14c60dac2fb8ed162429943`. Exact-SHA CI run `51454256008` is green: `changes`, `check`, `integration`, `e2e` (151/151), and `load-test`; `deploy` skipped. The documentation-only recording commit and its own CI are linked in PR #53.
- Local proofs used production builds, Chromium, PostgreSQL, isolated `/tmp` media, and loopback listeners only. The restart smoke manages its own process on `127.0.0.1:3102`; no public listener, tunnel, production configuration, or VPS change was used.

## Delivery history

These SHAs and runs describe the integrated graphic delivery only. They are not
current test totals or a substitute for the current CI baseline.

| Semantic change | SHA | Recorded evidence |
| --- | --- | --- |
| Compatible graphic reading | `a185da1` (`feat(content): add compatible graphic reading`) | Derived legacy fields, media identity, write guards, authorized resolver, and editor/projector/player rendering. |
| Graphic creation and conversion | `187f0b0f259617744cbad9cc8b9b46279b01803b` | [CI 51424281164](https://github.com/machenwenn/slide-solution/actions/runs/51424281164), green. |
| Direct structured editing | `f7cadb9f64ee79b61367f79990655bba7bedc1ac` | [CI 51431416742](https://github.com/machenwenn/slide-solution/actions/runs/51431416742), green. |
| Generation-safe image import | `746431e2a594afb033968ecc328c49fb5efd910e` | Atomic association, alt/fit/focal editing, operation tracking, and media lifecycle CI. |
| Floating-point gesture assertion | `250ac150bdafaea889602846f2ec18e7d5279bcf` | [CI 51440269887](https://github.com/machenwenn/slide-solution/actions/runs/51440269887), green with 145 E2E tests. Run `51438521394` failed only because equivalent subtraction orders differed by `3×10⁻¹⁴`; no check was disabled. |
| Graphic session media | `01a155f6968e03f1988d2b2416a90c42039ca2e9` | [CI 51447137878](https://github.com/machenwenn/slide-solution/actions/runs/51447137878), green with 148 E2E tests. |
| Responsive scale correction | `38dfef76f48c47aac14c60dac2fb8ed162429943` | [CI 51454256008](https://github.com/machenwenn/slide-solution/actions/runs/51454256008), green with 151 E2E tests. |

## Editor Undo/Redo race found during integration

The first integrated run exposed an existing editor Undo/Redo race: a visible
structural result could arrive before asynchronous replay left `history.busy`,
so the next keyboard action was ignored. The targeted test was run against the
detached baseline `57ae116` and the integrated branch, confirming the baseline
race rather than a graphic-format parsing failure.

Commit `10dce8d` (`fix(editor): serialize undo redo actions`) serializes user
Undo/Redo actions, waits for earlier actions before each replay, and includes the
queue in Present, Back, and beforeunload guards. After the fix, both affected
scenarios passed five consecutive local repetitions each (10/10). The initial
failed CI run remains recorded in PR #53; no check was disabled or removed.

## Responsive defect found by acceptance

The first touch proof found a real nested-transform defect. `ContentGraphicRenderer` measured `getBoundingClientRect()` inside the scaled `SlideStage` and applied another scale, reducing the image to 38×34 CSS pixels and leaving a 44-pixel resize handle over its center. The correction measures untransformed layout dimensions with `clientWidth`/`clientHeight`. The mobile proof now requires the move target to exceed 88 pixels in both dimensions before performing a real CDP touch drag. All 22 graphic E2E scenarios pass after the correction; no check was disabled.

## Requirement coverage

| Domain | Evidence |
| --- | --- |
| Three models | `content-graphic-create.spec.ts` creates and reloads Title, Text and image, and Quote without automatic conversion. `content-graphic-acceptance.spec.ts` edits and projects all three, including accented, Chinese, and emoji text. |
| Direct editing and history | `content-graphic-edit.spec.ts` covers structured styles, numeric fields, IME/invalid drafts, pointer-commit saves, quote grouping, inversion, mobile selection, and overflow. `content-graphic-media.spec.ts` covers association, focal, replacement, and Undo/Redo. The 28 `editor-commands` tests include delayed/lost sends and stack ordering. |
| Import and association | Seven media scenarios cover real multipart import, localized failure/retry, cancellation, two files in flight, slide/generation changes, cross-account refusal, atomic Undo/Redo, and Present waiting for import. |
| Frozen sessions | Three session scenarios cover projector/player reconnect after replacement and deck deletion, exact historical host reads, ended-public denial, fresh-opening localized fallback, and launch refusal without a session row. |
| Real process restart | `scripts/smoke-graphic-restart.mjs` deletes the source deck, stops the production process, starts a new one, reloads the projector, rejoins the player, and compares bytes and normalized dimensions. The final run passed every check, including a new Prisma client reading `imageId = mediaId`. |
| Desktop fidelity | Eleven integrated PNG captures cover editor/projector Text and image at 1280×720, 1920×1080, and 1024×768, plus edited Title and Quote projection. Fonts are ready, every captured viewport is asserted at 16:9 within rounding, projector live chrome is hidden only during captures so overlapping QR/timer/reaction controls cannot contaminate the slide region, and the images were visually inspected for clipping, blank rendering, distortion, and handle interference. |
| Mobile and tablet | Real touch selection, alt input with `é和 😀`, CDP touch movement, one save per completed gesture, zero saves on resize, internal-only scrolling, and 16:9 rendering pass at 390×844, 844×390, and 1024×768. |
| Privacy | HTTP media responses and WebSocket frames contain no speaker note, storage root/key, or pre-reveal `correctIndex`. The session payload retains the authorized asset id but not private notes or internal paths. Existing notes/concurrency smokes remain green. |
| Regression | 527 Vitest tests, 22 focused graphic Playwright scenarios, 37/37 graphic HTTP/PostgreSQL checks, 23/23 media lifecycle checks, strict typecheck, strict ESLint, i18n generation check, and production build pass locally. Full CI also runs the complete classic/quiz/leaderboard/load suites. |

## Visual proof files

- `editor-text-image-{1280x720,1920x1080,1024x768}.png`
- `projector-text-image-{1280x720,1920x1080,1024x768}.png`
- `projector-title-1280x720.png`
- `projector-quote-1280x720.png`
- `mobile-390x844.png`, `mobile-844x390.png`, `tablet-1024x768.png`

Independent renderer fixtures remain in `apps/web/src/components/content-graphic/render/proofs/`. The integrated captures above use the real application, real multipart media, editor/projector routes, and loaded fonts rather than a demonstration bench.

## Scale and request-count measurements

Raw results are preserved in [performance-classic-base.json](performance-classic-base.json), [performance-classic-integration.json](performance-classic-integration.json), and [performance-graphic-integration.json](performance-graphic-integration.json). The reproducible driver is `scripts/bench-editor-scale.mjs`.

Method: one warm-up load, then three reloads per deck; the median is reported. Typing is one 12-character sample with 20 ms between keys, so these are local comparative measurements, not production SLAs. The base was a detached worktree at exactly `57ae11648294ce494262a1bb123bd72e2640be1b`, removed after the run. Classic decks isolate regression risk; the graphic-integration run additionally measures structured typing and the sequential overflow/present path.

| Deck | Median load | Typing ms/character | Present | Saves while typing | Saves on selection/resize |
| --- | ---: | ---: | ---: | ---: | ---: |
| Classic baseline 100 | 108.59 ms | 31.41 | n/a | 1 | 0 |
| Classic integration 100 | 103.53 ms | 30.79 | n/a | 1 | 0 |
| Classic baseline 500 | 252.07 ms | 46.47 | n/a | 1 | 0 |
| Classic integration 500 | 247.83 ms | 43.72 | n/a | 1 | 0 |
| Graphic integration 100 | 113.52 ms | 28.48 | 2.02 s | 1 | 0 |
| Graphic integration 500 | 304.91 ms | 37.12 | 10.46 s | 1 | 0 |

No classic regression appears in this sample. The 500-unique-graphic present measurement is deliberately sequential and takes about 10.5 seconds locally; it does not mount 500 renderers simultaneously and is recorded as a known scalability limit, not hidden.

## Repeat commands

Use an isolated migrated database and an absolute temporary media directory. The restart command builds first, then starts and stops only its own loopback process:

```bash
pnpm build
DATABASE_URL="$DATABASE_URL" MEDIA_STORAGE_DIR=/tmp/graphic-integration-media \
  node --import tsx scripts/smoke-graphic-restart.mjs
```

Benchmark against an already running loopback build:

```bash
BASE_URL=http://127.0.0.1:3103 DATABASE_URL="$DATABASE_URL" \
  BENCH_LABEL=graphic-integration BENCH_GRAPHIC=1 BENCH_OUTPUT=/tmp/graphic-integration-scale.json \
  node --import tsx scripts/bench-editor-scale.mjs
```

Omit `BENCH_GRAPHIC=1` for the classic baseline/integration comparison. Activation, coordinated backup/restore, orphan recovery, and application-only rollback are documented in `docs/content-graphic-integration.md` and `docs/media-storage.md`.

## Known limits

- Proofs are Chromium-only; physical phones, Safari/Firefox, and assistive-technology testing remain outside this run.
- Scale numbers are local microbenchmarks with one typing sample, not a capacity guarantee or a production performance budget.
- Automatic orphan-file purging remains disabled. Reconciliation uses the read-only inventory/orphan report and coordinated backups.
- The first graphic Pick Answer remains deferred to the next product-validated PR.
- Production writes remain disabled by default. No production activation was performed.

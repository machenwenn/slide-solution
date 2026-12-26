# Graphic selection handles acceptance

- **Base:** `aad424e37de917a9574dc1bb4ed3d54610403862`
- **Code candidate:** `604073c8d9dcc606649b2b6ff401f00a1dcffe4c`
- **Executed:** 2026-12-26, local Linux sandbox, Node 22.24.0, pnpm 12.23.0, Next.js 15.5.29, Chromium 160, PostgreSQL 17, Redis 8
- **Scope:** eight resize handles, off-center pointer deltas, workspace-clipped selection, plan-clipped artwork and unselected targets, slide-change invalidation, localized handle names

## Invariants and rollback

The GraphicContentV1 document, question engine, projection, media model, database schema, migrations and feature flags are unchanged. Artwork remains clipped to the 1600×900 plan. A completed resize still produces at most one history transaction; viewport and slide changes cancel temporary gestures without writing.

Rollback is a revert of the code candidate. No data migration or flag change is required.

## Verification executed

| Check | Result | Evidence |
| --- | --- | --- |
| Off-center regression before the fix | Expected failure: width 440 and height 330 instead of 412 and 240 | Characterization run preceding the code edit |
| Gesture and stage Vitest suites | 27 tests passed | `pnpm --filter @slide-solution/web exec vitest run src/components/content-graphic/gestures src/components/editor/slide-stage-geometry.test.ts` |
| Full unit and script suites | 33 script, 311 shared and 430 web tests passed | `pnpm test` |
| Static checks | ESLint, strict TypeScript and locale freshness passed | `pnpm lint`, `pnpm typecheck`, `pnpm i18n:check` |
| Semantic naming | Branch and all new changes passed | `node scripts/check-semantic-naming.mjs --base origin/dev --head HEAD --branch fix/graphic-selection-handles --base-ref dev` |
| Production build | Passed | `pnpm build` |
| Targeted Chromium E2E | 17 tests passed in 59.8 seconds, one worker | [Raw log](graphic-selection-handles-604073c/e2e-chromium-604073c.txt) |
| External-call audit | 469 files scanned, zero external runtime references | `pnpm audit:external` |

The E2E run covered `content-graphic-edit.spec.ts`, `content-graphic-viewport.spec.ts` and `editor-responsive.spec.ts`. The new browser cases verify eight directions, 10 CSS pixel visuals inside 44 CSS pixel targets, an east handle whose center is outside the plan, effective hit testing with `elementFromPoint`, a real off-center drag with one save, Undo, and grid navigation between slides reusing object IDs.

Before/after captures were generated at `test-results/content-graphic-handles/before-outside-resize.png` and `after-outside-resize.png`. They remain outside the repository according to the capture policy. Chromium touch is not a physical-device proof; Safari, WebKit and real phones were not tested.

## Bundle comparison

The same production-build script measured `/play` on both SHAs with Node 22.24.0 and Next.js 15.5.29.

| Route | Base gzip | Candidate gzip | Delta | Base Brotli | Candidate Brotli | Delta |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| `/play` | 308,411 B | 308,632 B | +221 B (+0.07%) | 266,441 B | 266,647 B | +206 B (+0.08%) |

Raw reports: [base](graphic-selection-handles-604073c/player-bundle-base-aad424e.json) and [candidate](graphic-selection-handles-604073c/player-bundle-604073c.json). The increase comes from the additional localized strings and editor code reachable from shared surfaces; no new runtime dependency was added.

## Performance observations

The existing `scripts/perf-editor.mjs` sanity protocol passed 15/15 checks on the base and 15/15 on the candidate for 10, 100 and 500 slides. These are single-sample shared-sandbox observations, not the final composition benchmark.

The first candidate 500-slide load sample was 651 ms versus 354 ms on the base. Alternating repeats did not reproduce a regression:

| 500-slide run | Base load | Candidate load | Base typing input | Candidate typing input |
| --- | ---: | ---: | ---: | ---: |
| Alternating repeat 1 | 453 ms | 388 ms | 164 ms | 123 ms |
| Alternating repeat 2 | 450 ms | 420 ms | 169 ms | 155 ms |

Every repeated run retained one debounced write per 20-keystroke burst and passed all sanity checks. Raw logs are preserved in [this evidence directory](graphic-selection-handles-604073c/). No capacity decision is made from these samples.

## Remaining verification

GitHub CI, all three E2E shards and the merged report must run on the exact PR head. The full same-slide composition benchmark, physical mobile matrix and later document/media/selection/rotation lots remain outside this correction.

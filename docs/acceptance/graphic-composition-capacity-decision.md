# Graphic composition capacity decision

## Decision

**Maintain the 32-object production limit. `capacityChange` is `false`.**

The same-slide measurements do not establish production capacity above 32 objects. The 64/128/256-object stress fixtures are illegal production documents measured only by local server-side rendering. Several indicative preview targets are also missed, and the small V1 reference is variable across repeated runs. No progressive-capacity review was performed or authorized by this work.

Recorded on 2026-12-27. Values below are rounded to two decimals; exact samples and summaries remain in ignored `artifacts/graphic-composition/` output, not in Git.

## Evidence identity and protocol

- Base production build: `ee0ea759514b0a338c8a6d8231d1c2426d23361f` (`dev`).
- Primary candidate production build: `304d728b35d7e5fef2ee165a2f0dc6536426c108`.
- Primary desktop, lifecycle, and navigation harness: `304d728b35d7e5fef2ee165a2f0dc6536426c108`.
- Mobile harness: `fcd097ddcd24217e15207eb21a4629e28b264814`, which adds failure diagnostics only.
- Focused acceptance build: `fcd097ddcd24217e15207eb21a4629e28b264814`; the read-only smoke correction is `b739e76`.
- Repeated V1 reference harness: `5414596b57cfbdf70d013c6348f3ebef6d3a405d`; its candidate build is `fcd097ddcd24217e15207eb21a4629e28b264814`.
- There is no `apps/` or `packages/` difference between the base and these candidate script commits. Each compared pair uses the same harness SHA, protocol, fixtures, and recorded environment.
- Environment: Node 22.24.0, pnpm 12.23.0, Next.js 15.5.29, Chromium 160.0.8195.19, Linux 6.18.62, Xeon Platinum 8581C, 5 cores, 6,359,326,720 bytes memory. Headless production builds used default graphics, no CPU throttling, and unknown power source.
- Desktop viewport: 1500×900 at density 1. Mobile: 390×844 at density 2, using viewport emulation and mouse input, not physical touch hardware.
- Primary protocol: 3 warmups and 30 repetitions per scenario; one cold first-context load and warm reloads; real `requestAnimationFrame` intervals during a five-second drag; repeated heap and DOM samples; request counts and POST bytes.
- Action timing is Playwright wall time plus two `requestAnimationFrame` callbacks, including automation overhead. Save stabilization is outside action timings. `decks.get` deep comparison follows every commit and restoring Undo.
- The 16-object selection measure performs 16 real clicks. Its candidate p95 values are 648.95 ms (`intermediate`), 658.21 ms (`limit`), 682.00 ms (`dense`), 683.44 ms (`overlap`), and 620.51 ms (mobile `limit`); it is not compared with the single-selection target.

Reproduce with `pnpm bench:graphic-composition` and compare paired output with `node scripts/graphic-composition-comparison.mjs --base <base.json> --candidate <candidate.json> --output <comparison.json>`. Use a disposable database and loopback production server. `BENCH_HISTORICAL_REPETITIONS=30` controls the separate read-only V1 reference sample.

## Candidate distributions

Each cell is p50 / p95 / max in milliseconds. All listed action and frame summaries have zero errors.

| Scenario | Selection | Move | Undo | Frame interval |
| --- | ---: | ---: | ---: | ---: |
| simple | 67.05 / 85.60 / 96.29 | 48.77 / 49.35 / 51.02 | 57.48 / 72.30 / 87.91 | 16.70 / 16.70 / 16.80 |
| intermediate | 76.98 / 86.04 / 86.72 | 48.74 / 49.48 / 56.17 | 56.63 / 74.25 / 108.34 | 16.70 / 16.71 / 16.80 |
| limit | 69.79 / 85.65 / 102.34 | 48.57 / 49.45 / 50.56 | 71.05 / 87.71 / 113.09 | 16.70 / 16.70 / 16.80 |
| dense | 77.51 / 87.81 / 96.94 | 48.79 / 50.59 / 51.57 | 69.53 / 85.35 / 104.02 | 16.70 / 16.70 / 16.80 |
| overlap | 71.91 / 85.01 / 94.72 | 48.64 / 49.51 / 49.76 | 70.84 / 87.71 / 102.48 | 16.70 / 16.71 / 16.80 |
| media | 66.16 / 89.14 / 100.44 | 48.53 / 49.21 / 49.27 | 56.77 / 72.24 / 88.79 | 16.70 / 16.70 / 16.80 |
| mobile-limit | 73.64 / 85.24 / 85.44 | 48.58 / 49.15 / 52.04 | 56.32 / 73.26 / 87.04 | 16.70 / 16.80 / 16.80 |

## Exact base/candidate p95 comparison

Values are base → candidate in milliseconds.

| Scenario | Selection | Move | Group move | Resize | Rotation | Layer | Align | Undo |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| simple | 81.87 → 85.60 | 49.51 → 49.35 | — | 82.74 → 82.54 | 82.63 → 82.70 | 70.31 → 70.37 | 69.49 → 70.16 | 72.58 → 72.30 |
| intermediate | 85.50 → 86.04 | 49.45 → 49.48 | 49.64 → 49.59 | 82.63 → 82.92 | 83.03 → 83.21 | 69.94 → 70.20 | 68.45 → 69.35 | 73.54 → 74.25 |
| limit | 85.52 → 85.65 | 49.06 → 49.45 | 49.82 → 50.10 | 96.44 → 82.83 | 82.80 → 82.89 | 69.11 → 71.09 | 68.99 → 68.44 | 87.77 → 87.71 |
| dense | 93.86 → 87.81 | 50.57 → 50.59 | 49.02 → 48.97 | 82.50 → 83.47 | 93.14 → 83.38 | 80.78 → 69.49 | 72.35 → 67.16 | 92.16 → 85.35 |
| overlap | 89.38 → 85.01 | 49.79 → 49.51 | 49.18 → 50.97 | 82.71 → 82.78 | 83.41 → 83.77 | 69.60 → 71.19 | 78.42 → 79.44 | 87.75 → 87.71 |
| media | 84.27 → 89.14 | 49.16 → 49.21 | — | 83.25 → 83.60 | 82.83 → 82.96 | 70.60 → 70.20 | 68.98 → 69.52 | 71.89 → 72.24 |
| mobile-limit | 95.23 → 85.24 | 48.75 → 49.15 | 48.97 → 48.66 | 82.64 → 83.54 | 82.26 → 82.21 | 69.11 → 69.76 | 69.43 → 69.02 | 72.95 → 73.26 |

None of these seven primary comparisons flags a p95 regression exceeding both 15% and 5 ms.

## Reference targets

| Measure | Result | Verdict |
| --- | --- | --- |
| Desktop single selection p95 | 85.01–89.14 ms | Meets ≤100 ms |
| Desktop single-move preview p95 | 49.21–49.51 ms except `dense` at 50.59 ms | `dense` misses ≤50 ms |
| Desktop group-move preview p95 | `limit` 50.10 ms and `overlap` 50.97 ms; other applicable scenarios 48.97–49.59 ms | `limit` and `overlap` miss ≤50 ms |
| Desktop resize preview p95 | 82.54–83.60 ms | All miss the indicative 50 ms preview reference |
| Desktop rotation preview p95 | 82.70–83.77 ms | All miss the indicative 50 ms preview reference |
| Desktop layer preview p95 | 69.49–71.19 ms | All miss the indicative 50 ms preview reference |
| Desktop alignment preview p95 | 67.16–79.44 ms | All miss the indicative 50 ms preview reference |
| Desktop Undo p95 | 72.24–87.71 ms | Meets ≤150 ms |
| Desktop frame interval p95 | 16.70–16.71 ms | Meets ≤25 ms |
| Desktop visual error | Maximum 0.0212 CSS px | Meets ≤1 CSS px |
| Mobile selection / move / frame / Undo p95 | 85.24 / 49.15 / 16.80 / 73.26 ms | Meets ≤150 / 100 / 40 / 250 ms |
| Mobile visual error | Maximum 0.0274 CSS px | Meets ≤1 CSS px |
| Writes during every five-second frame drag | 0; exactly 1 release commit | Meets zero-writes-per-frame requirement |

These are local reference measurements, not production SLAs. The preview misses remain visible and are not waived by the capacity decision.

## Document bytes, requests, and visual error

`updateSlide` responses are the cumulative count in the final network snapshot. POST bytes are the p95 of measured commits. Media requests include GET and HEAD and exactly match the client budget in every valid report.

| Scenario | Fixture bytes | POST bytes p95 base → candidate | updateSlide responses base → candidate | Media requests base → candidate | Media bytes base → candidate | Visual max px base → candidate |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| simple | 1,778 | 1,999 → 1,999 | 604 → 604 | 68 → 68 | 240,414 → 240,414 | 0.0211 → 0.0211 |
| intermediate | 5,341 | 5,975 → 5,975 | 724 → 724 | 272 → 272 | 257,890 → 257,890 | 0.0186 → 0.0186 |
| limit | 10,600 | 11,198 → 11,198 | 724 → 724 | 272 → 272 | 257,890 → 257,890 | 0.0196 → 0.0196 |
| dense | 25,569 | 26,211 → 26,211 | 724 → 724 | 0 → 0 | 0 → 0 | 0.0148 → 0.0148 |
| overlap | 11,371 | 12,027 → 12,027 | 724 → 724 | 272 → 272 | 257,890 → 257,890 | 0.0134 → 0.0134 |
| media | 3,840 | 4,047 → 4,047 | 604 → 604 | 272 → 272 | 257,890 → 257,890 | 0.0196 → 0.0196 |
| mobile-limit | 10,600 | 11,198 → 11,198 | 724 → 724 | 280 → 288 | 273,060 → 288,230 | 0.0273 → 0.0273 |

## Regression investigations

### Lifecycle

The one-repetition lifecycle companion run flagged three load deltas. The independent 30-repetition `simple` campaign did not reproduce them:

| Metric | Lifecycle single-sample delta | Independent 30-sample p95 delta |
| --- | ---: | ---: |
| Initial stable | +33.54 ms / +16.81% | −16.63 ms / −6.66% |
| Media first frame | +36.17 ms / +21.73% | −19.47 ms / −9.01% |
| Media decoded | +32.56 ms / +18.64% | −21.10 ms / −9.51% |

The alerts remain recorded, but the repeated evidence does not support a consistent regression.

Lifecycle p95 values are base → candidate: grid open 100.36 → 100.17 ms, grid close 587.28 → 572.18 ms, 50 slide transitions 75.38 → 83.32 ms, 20 creation loads 143.92 → 162.70 ms, and deletion 23.00 → 24.24 ms. None of those lifecycle deltas exceeds both investigation thresholds. Navigation emitted zero document writes.

Navigation p95 values are also base → candidate:

| Slides | Closed list | Grid |
| ---: | ---: | ---: |
| 10 | 87.56 → 91.48 ms | 560.13 → 562.86 ms |
| 100 | 90.30 → 89.71 ms | 587.69 → 596.16 ms |
| 500 | 132.11 → 104.33 ms | 591.18 → 470.18 ms |

No navigation delta exceeds both investigation thresholds. Each cell contains 10 samples; this is not a 30-independent-run navigation campaign.

### Repeated V1 reference

Two independent pairs used 30 repetitions per preset and harness `5414596b57cfbdf70d013c6348f3ebef6d3a405d`; the second pair reversed the execution order. The first pair flagged Undo `title` (64.39 → 80.96 ms), selection `quote` (61.31 → 76.56 ms), and Redo `text-image` (64.70 → 78.81 ms). The reversed pair did not reproduce any of them and instead flagged selection `text-image` (61.40 → 82.49 ms), which the first pair did not flag (62.24 → 61.30 ms). No metric is flagged in both pairs.

The p95 ranges below show the run-to-run variability; each side of each pair has 30 samples and zero errors.

| Preset | Selection base → candidate ranges | Move base → candidate ranges | Undo base → candidate ranges | Redo base → candidate ranges |
| --- | ---: | ---: | ---: | ---: |
| title | 69.60–74.21 → 61.55–68.61 | 83.18–83.49 → 83.19–83.55 | 64.39–79.88 → 70.94–80.96 | 66.28–73.08 → 64.70–71.67 |
| quote | 61.07–61.31 → 64.39–76.56 | 83.28–83.32 → 83.20–83.40 | 65.55–71.49 → 73.39–80.94 | 65.67–74.08 → 73.48–80.29 |
| text-image | 61.40–62.24 → 61.30–82.49 | 83.34–83.35 → 83.21–84.49 | 64.73–74.37 → 64.44–76.05 | 64.70–65.23 → 64.69–78.81 |

No stable V1 regression is claimed. The variability itself remains a limitation, and these local V1 measures are not production SLO evidence. V2-only measures are `null` for this current-code V1 reference.

## SSR-only stress evidence

Each cell has 30 local `renderToStaticMarkup` samples and zero errors. HTML bytes and render times are base → candidate.

| Objects | Variant | HTML bytes | Render p95 ms | Render max ms |
| ---: | --- | ---: | ---: | ---: |
| 64 | mixed | 23,067 → 23,067 | 5.16 → 4.73 | 13.39 → 10.98 |
| 64 | text | 47,417 → 47,417 | 5.35 → 10.29 | 5.66 → 17.50 |
| 128 | mixed | 45,827 → 45,827 | 2.21 → 3.55 | 2.68 → 7.25 |
| 128 | text | 93,601 → 93,601 | 6.82 → 4.47 | 9.49 → 4.66 |
| 256 | mixed | 91,491 → 91,491 | 4.97 → 4.35 | 5.48 → 4.67 |
| 256 | text | 186,113 → 186,113 | 12.42 → 8.85 | 14.04 → 14.26 |

Scope is strictly `server-ssr-only`: no illegal document was written to PostgreSQL, no validator or API limit was relaxed, and database writes and media requests were zero. The synthetic fixtures bypass the document validator only inside this local harness. These runs make no browser layout, paint, pointer-input, frame, media-decode, network, storage, history, snapshot, or realtime claim. They cannot activate a capacity increase.

## Player bundle and rendering boundary

Independent exact production builds collected the deduplicated `/layout` plus `/play` initial JavaScript with the same Node and Next.js versions:

| Measure | Base | Candidate | Delta |
| --- | ---: | ---: | ---: |
| Raw bytes | 1,041,511 | 1,041,511 | +0 B / 0.00% |
| Gzip bytes | 306,815 | 306,812 | −3 B / approximately 0.00% |
| Brotli bytes | 265,021 | 265,035 | +14 B / 0.01% |

Each side has 12 initial chunks. None contains `data-import-image`, `data-graphic-layers-panel`, `data-graphic-properties`, or `data-resize-handle`. Four static rendering-boundary tests and two Chromium rendering-boundary scenarios also passed. This supports player-import absence; it is not a claim that every dynamic chunk was absent.

## Focused functional acceptance

At the focused acceptance build, 108 Chromium scenarios passed with one worker and zero failures:

- 12 arrangement, 6 collective-selection, 10 edit/history, 6 rotation, 5 layers, and 4 free-object scenarios;
- 3 graphic-session, 1 V2-media, 1 V2-reader, 1 viewport, and 4 integrated-acceptance scenarios;
- 3 creation, 6 library, 10 media, 2 GIF, and 2 transparency scenarios;
- 2 rendering-boundary, 24 editor-draft, and 6 responsive scenarios.

These cover historical opening without saves, off-plan handles, grid and reused IDs, mobile layout, blank multilingual compositions, duplication/layers/reading order, rotation/resize/alignment/distribution, Undo/Redo and lost-save replay, existing questions, frozen sessions, and read-only readers. Additional passed checks were 43 graphic-content smoke checks, 37 V2-media checks, 23 media checks, 68/68 concurrency checks, 6 read-only smoke checks, and 4 static rendering-boundary tests. The read-only smoke initially had an outdated URL assertion; commit `b739e76` corrected it to require the session query, and the complete smoke then passed.

This focused record does not imply full-repository CI, physical phones, Safari/iOS, assistive-technology audit, human visual review, production deployment, or production capacity. One earlier mobile attempt stopped at repetition 13 on a resize-save timeout and produced no valid report; the repeated 30-repetition mobile report passed, but the earlier timeout's root cause was not established. Final repository-wide checks and exact-head CI are recorded separately in the pull request.

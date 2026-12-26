# Player bundle measurements — 2026-12-25

> Historical acceptance evidence. These local snapshots describe the exact SHAs
> below; they are not the current CI baseline or a claim about current bundle
> size. See [the bundle guide](../../player-bundle.md) for the policy and
> [current CI status](../../ci.md) for current test execution.

## Method and environment

Every measurement used a deleted `.next` directory followed by a full
`NEXT_TELEMETRY_DISABLED=1 pnpm build`. The same collector from commit
`e900f2d0ecffe46d8ac3e2be01ede7eaeddba9d8` measured every build with Node
`v22.24.0`, Next.js `15.5.29`, gzip level 9 and Brotli quality 11. The initial
files are the deduplicated JavaScript union of `/layout` and the route manifest
entries. CSS and dynamic imports are excluded. Sizes below are exact bytes, not
the rounded kB displayed by Next.js.

These local Node 22 reports must not be mixed with CI Node 24 artifacts. CI
records its own environment and compares only compatible reports.

| Snapshot | Built SHA | JSON evidence |
| --- | --- | --- |
| Development baseline | `02a5473e1347be032fd605cd299c9200f8dc9d7e` | [development-baseline-02a5473.json](development-baseline-02a5473.json) |
| Input validation bounds | `37bdaf6ae6f21e0de1da6fbfbc193cfbc56b2ebd` | [input-validation-bounds-37bdaf6.json](input-validation-bounds-37bdaf6.json) |
| Zod upgrade | `58b5e52b0dcf45206e2d60dad9dc42c0403475b1` | [input-validation-zod-58b5e52.json](input-validation-zod-58b5e52.json) |
| Export hardening | `9149c4e5e1e4f4129c9c2da907e86ba35c07e7fe` | [input-validation-exports-9149c4e.json](input-validation-exports-9149c4e.json) |
| Realtime smoke alignment | `a04dfb94e2e9cd663c3a032a6df9ad8a98d63044` | [realtime-smoke-disabled-kick-a04dfb9.json](realtime-smoke-disabled-kick-a04dfb9.json) |
| Bundle collector | `e900f2d0ecffe46d8ac3e2be01ede7eaeddba9d8` | [player-bundle-collector-e900f2d.json](player-bundle-collector-e900f2d.json) |

## Route-by-route results

`Next JS` is the route's rounded First Load JS from the Next.js build output and
is included for comparison with the previous diagnostic. All deltas use the
exact gzip bytes against the development baseline.

| Snapshot | Route | Next JS | Files | Raw B | Gzip B | Δ gzip vs baseline | Brotli B |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Development baseline | `/play` | 294 kB | 12 | 1 005 067 | 294 814 | 0 (0.00%) | 254 151 |
| Development baseline | `/host/[pin]` | 299 kB | 13 | 1 017 300 | 298 989 | 0 (0.00%) | 257 818 |
| Development baseline | `/presentations/[id]` | 299 kB | 12 | 1 027 991 | 299 848 | 0 (0.00%) | 258 171 |
| Input validation bounds | `/play` | 295 kB | 12 | 1 005 981 | 295 165 | +351 (+0.12%) | 254 333 |
| Input validation bounds | `/host/[pin]` | 299 kB | 13 | 1 018 210 | 299 337 | +348 (+0.12%) | 257 997 |
| Input validation bounds | `/presentations/[id]` | 300 kB | 12 | 1 028 907 | 300 201 | +353 (+0.12%) | 258 349 |
| Zod upgrade | `/play` | 308 kB | 12 | 1 042 879 | 308 455 | +13 641 (+4.63%) | 266 039 |
| Zod upgrade | `/host/[pin]` | 312 kB | 13 | 1 055 108 | 312 627 | +13 638 (+4.56%) | 269 707 |
| Zod upgrade | `/presentations/[id]` | 313 kB | 12 | 1 065 805 | 313 489 | +13 641 (+4.55%) | 270 064 |
| Export hardening | `/play` | 308 kB | 12 | 1 042 964 | 308 368 | +13 554 (+4.60%) | 266 108 |
| Export hardening | `/host/[pin]` | 312 kB | 13 | 1 055 239 | 312 555 | +13 566 (+4.54%) | 269 787 |
| Export hardening | `/presentations/[id]` | 313 kB | 12 | 1 065 942 | 313 428 | +13 580 (+4.53%) | 270 161 |
| Realtime smoke alignment | `/play` | 294 kB | 12 | 1 004 569 | 294 766 | -48 (-0.02%) | 254 067 |
| Realtime smoke alignment | `/host/[pin]` | 298 kB | 13 | 1 016 962 | 298 857 | -132 (-0.04%) | 257 649 |
| Realtime smoke alignment | `/presentations/[id]` | 299 kB | 12 | 1 027 653 | 299 716 | -132 (-0.04%) | 258 002 |
| Bundle collector | `/play` | 294 kB | 12 | 1 005 067 | 294 814 | 0 (0.00%) | 254 151 |
| Bundle collector | `/host/[pin]` | 299 kB | 13 | 1 017 300 | 298 989 | 0 (0.00%) | 257 818 |
| Bundle collector | `/presentations/[id]` | 299 kB | 12 | 1 027 991 | 299 848 | 0 (0.00%) | 258 171 |

The bundle-collector snapshot has zero raw, gzip and Brotli delta against the
development baseline on every measured route. That change adds measurement and
reporting only; no optimization or performance gain is claimed.

## Isolated input-validation comparisons

| Transition | Route | Gzip delta | Relative |
| --- | --- | ---: | ---: |
| Validation bounds → Zod upgrade | `/play` | +13 290 B | +4.50% |
| Validation bounds → Zod upgrade | `/host/[pin]` | +13 290 B | +4.44% |
| Validation bounds → Zod upgrade | `/presentations/[id]` | +13 288 B | +4.43% |
| Zod upgrade → Export hardening | `/play` | -87 B | -0.03% |
| Zod upgrade → Export hardening | `/host/[pin]` | -72 B | -0.02% |
| Zod upgrade → Export hardening | `/presentations/[id]` | -61 B | -0.02% |

The Zod 4.6.7 commit therefore accounts for 13 290 additional gzip bytes on
`/play`. It exceeds 10 KiB but remains below 5%, so the experimental warning
does not fire: both conditions are required. The complete input-validation and
export-hardening sequence is +13 554 bytes (+4.60%) against the development
baseline, also below 5%. These are measurements to investigate, not release
gates.

## Main import paths and separation

- `apps/web/src/app/layout.tsx` imports `apps/web/src/lib/trpc.tsx`, bringing
  TanStack Query, tRPC and superjson into the shared layout, plus shared locale
  data.
- `apps/web/src/app/play/page.tsx` imports
  `apps/web/src/app/play/play-client.tsx`, which imports
  `apps/web/src/lib/socket.ts` (Socket.IO client) and the static registry in
  `apps/web/src/components/slides/index.tsx`.
- That registry statically imports every slide component. In particular,
  `apps/web/src/components/slides/content.tsx` imports `GraphicContentView`,
  `GraphicPresetPicker`, `GraphicPropertiesPanel`, `useGraphicCommit`, the deck
  draft context and editor frames. Player-only registry entries and root tRPC
  provider scope are optimization experiments for a separate change, not changes
  made by this report.
- `/presentations/[id]` is measured independently as the heavy editor route.
  There is no separate chart route in this application; graphic/editor code is
  not re-attributed to `/play` or hidden from the editor measurement.

## Verification and limits

At the snapshot era represented by these files:

- `pnpm test`: 625 tests passed (7 script tests, 299 shared, 319 web).
- `pnpm lint` and `pnpm typecheck`: passed on the bundle-collector commit.
- Full normal production build: passed on the exact bundle-collector SHA.
- Source-map build and module collector: 36 build chunks processed; 6 missing
  maps were explicitly reported as unavailable, not zero. Source maps were not
  added to the report artifacts.
- Workflow YAML parsing and the seven synthetic collector tests passed,
  covering shared chunks, dynamic imports, changed filenames, missing
  manifests/chunks, comparison thresholds and private module reporting.

Those counts are historical and must not be presented as current totals. Later
GitHub-hosted bundle verification is recorded in run
[51918377092](https://github.com/machenwenn/slide-solution/actions/runs/51918377092);
the current `dev` baseline passed run
[51948868053](https://github.com/machenwenn/slide-solution/actions/runs/51948868053).
See [CI reliability](../../ci.md) for current counts.

Real cold-browser/mobile measurements and external telemetry were not collected.
No weekly scheduled run was recorded at the time of this documentation review,
so the workflow definition is not evidence of weekly execution. The cold-browser
recipe remains a manual verification step.

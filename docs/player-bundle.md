# Player initial JavaScript measurement

## Policy

Track the player's initial JavaScript on production builds. Compare compressed
bytes against the target branch, investigate material increases and preserve
mobile join performance. The previous 200 kB figure was illustrative and is not
a release gate. No byte-size threshold blocks a merge or a deployment.

## Method

`scripts/player-bundle.mjs` reads `apps/web/.next/app-build-manifest.json` after
a full production build. For each requested route it takes the union of
`/layout` and the route's manifest entries, deduplicates shared chunks and keeps
JavaScript only. CSS, source maps and dynamic imports are not initial-route
bytes. Raw, gzip (level 9) and Brotli (quality 11) sizes are measured per file
and then summed; gzip is not run over a synthetic concatenation.

The JSON report records the built SHA, generation time, Node and Next.js
versions, platform, route manifest keys, every initial file and exact byte
counts. A missing manifest, route or chunk fails visibly and never produces a
zero-sized report. A chunk without a source map is explicitly marked
`sourceMapAvailable: false` with a warning in the JSON and summary; its module
list is unavailable, not zero. Chunk hashes are read from the manifest, never
hardcoded.

`/play` is the player measurement. `/host/[pin]` and `/presentations/[id]` are
reported separately when requested so host and heavy editor code is not
attributed to the player route. Dynamic editor or graphic chunks remain outside
the initial-player total.

## CI comparison

The `check` job in `.github/workflows/ci.yml` collects `/play` immediately after
`pnpm build` and uploads `player-bundle-report` for 30 days. Pushes to `dev` and
`main` publish the reference. Each PR fetches the artifact associated
with the exact `pull_request.base.sha` using the authenticated `gh` CLI and the
same Node major and collector schema. If that artifact is absent or incompatible,
the summary says `Reference unavailable; rebuild the base manually`; no gain is
claimed and no zero is substituted.

The summary shows absolute and relative raw/gzip/Brotli deltas. An experimental
warning appears only when gzip grows by more than 10 KiB **and** more than 5%.
It is informational and does not block merging.

`.github/workflows/player-bundle-weekly.yml` defines a weekly schedule on `dev`
only when the SHA changed since the last successful report, plus manual dispatch.
It uses a clean runner and the full application, including Motion. With
`BUNDLE_SOURCE_MAPS=1`, it analyzes every build chunk and records source paths
plus uncompressed source-content bytes. These values identify modules; they do
not attribute an exact share of chunk gzip to each module. Source maps and
`sourcesContent` are not uploaded. Reports are retained for 30 days and no
third-party service receives them. Weekly source-map builds are for module
analysis only: their route totals are not compared with normal production
builds because `sourceMappingURL` comments can change the bytes.

At the time of this documentation review, the workflow was present on `dev` but
absent from the default `main` branch, and no scheduled run was recorded. Its
schedule must therefore not be cited as executed verification until a real run
is available.

## Local reproduction

```bash
pnpm db:generate
NEXT_TELEMETRY_DISABLED=1 pnpm build
node scripts/player-bundle.mjs \
  --route /play \
  --route '/host/[pin]' \
  --route '/presentations/[id]' \
  --sha "$(git rev-parse HEAD)" \
  --output artifacts/player-bundle/report.json \
  --summary artifacts/player-bundle/summary.md

# Optional exact-base comparison:
node scripts/player-bundle.mjs --route /play \
  --baseline /path/to/base-report.json \
  --output artifacts/player-bundle/comparison.json \
  --summary artifacts/player-bundle/comparison.md

pnpm test:scripts
```

The first reference and route comparisons are versioned under
[`docs/acceptance/player-bundle/`](acceptance/player-bundle/report.md). These
files are dated historical snapshots tied to exact SHAs; they are not the
current CI baseline. Use the artifact associated with the exact target base SHA
for new comparisons.

## Cold-browser verification

CI uses build artifacts and synthetic tests; it does not collect telemetry from
players. For a manual cold-mobile check, use a fresh browser profile or context
with cache disabled, record the document, `modulepreload` and initial route
requests separately from lazy/dynamic requests, and measure the time to the
first interactive question on a cold device. Repeat on the exact base and target
builds with the same device, network profile and browser version. Do not treat
preloaded or lazy chunks as necessary initial-route JavaScript, and do not send
the measurements to an external service.

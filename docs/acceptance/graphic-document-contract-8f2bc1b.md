# Graphic document contract acceptance

- **Base:** `aad424e37de917a9574dc1bb4ed3d54610403862`
- **Code candidate:** `8f2bc1bc0fbab80d51eb8059fb3dbaefbeb1ae54`
- **Executed:** 2026-12-26, local Linux sandbox, Node 22.24.0, pnpm 12.23.0, Next.js 15.5.29
- **Scope:** exclusive V1/V2 readers, V2 invariants and JSON fixtures, pure V1→V2 conversion, legacy-field derivation, media-reference extraction, and closed V2 write/presentation guards

## Delivered contract

GraphicContentV1 validation remains strict and unchanged. GraphicContentV2 adds normalized element rotation, independent paint and reading orders, 32-element and eight-image limits, explicit quote links, and non-null media-reference extraction. Conversion preserves IDs, geometry, rich text, styles, media properties, background and historical reading order without mutating the source.

A malformed V2 document cannot fall through to the opaque future reader. Opaque versions are limited to integers 3–1000 and retain their existing transport bounds. Historical adapter reads preserve V2 data, notes and legacy durations without constructing a mutation.

`CONTENT_GRAPHIC_V2_WRITES_ENABLED` is false by default and subordinate to every existing graphic/media prerequisite. This read-contract delivery deliberately refuses V2 writes, V2 history restoration and V2 presentation until compatible surface readers and frozen multi-media snapshots are delivered. No V2 production document is created.

## Verification executed

| Check | Result |
| --- | --- |
| New contract tests before implementation | 11 failed, including malformed V2 accepted as future |
| Final V2 contract suite | 13 tests passed |
| Historical adapter and server guard suites | 4 adapter tests and 8 server tests passed |
| Full scripts | 33 tests passed with `pnpm test` |
| Full shared package | 324 tests passed with `pnpm test` |
| Full web application | 427 tests passed with `pnpm test` |
| Static checks | `pnpm lint`, `pnpm typecheck`, `pnpm i18n:check` passed |
| External-call audit | 469 files scanned, zero external runtime references |
| Semantic naming | Branch and all new changes passed |
| Production build | `pnpm build` passed |

The JSON fixtures cover a historical V1 title and a V2 composition with three texts, two occurrences of one asset, distinct paint/reading orders and rotations of 0°, 15° and 30°. Tests also cover empty documents, 32/33 elements, 8/9 images, duplicate/missing order entries, record/ID mismatches, technical geometry bounds, normalized rotation, quote-link roles, forbidden V1/stacking/temporary-URL fields, over-bound derived text and repeated media references.

## Bundle comparison

| Route | Base gzip | Candidate gzip | Delta | Base Brotli | Candidate Brotli | Delta |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| `/play` | 308,411 B | 309,696 B | +1,285 B (+0.42%) | 266,441 B | 267,423 B | +982 B (+0.37%) |

Raw reports: [base](graphic-document-contract-8f2bc1b/player-bundle-base-aad424e.json) and [candidate](graphic-document-contract-8f2bc1b/player-bundle-8f2bc1b.json). The increase is the shared versioned document reader required by current and future surfaces. No dependency was added. Rendering-boundary separation and author-module elimination remain separate work.

## Rollback and remaining work

Revert `8f2bc1bc0fbab80d51eb8059fb3dbaefbeb1ae54`. The change is additive, has no migration and leaves V2 writes disabled by default. Do not roll back to a parser that accepts malformed V2 as an opaque future document.

GitHub CI must validate the exact PR head. Compatible editor/projector/player/thumbnail rendering, frozen multi-media relations, V2 conversion history and activation remain outstanding; no visual or physical-device acceptance is claimed for this shared-contract increment.

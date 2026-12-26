# Content rendering boundaries acceptance

## Identification

| Item | Value |
| --- | --- |
| Integrated base | `c8a477b352a7180d2947e4551fbf17a5d5a6f995` (includes the merged selection-handle and graphic-document PRs) |
| Candidate code | `85899cac3455c596da95c464a399d2ac3ae198ed` |
| Original pre-fix base | `aad424e37de917a9574dc1bb4ed3d54610403862` |
| Environment | Node `v22.24.0`, pnpm `12.23.0`, Next.js `15.5.29`, Playwright `1.66.0` |
| Scope | Content reading/author boundaries only; no SQL migration, new dependency, production flag, or question-engine rewrite |

The rebased code patch-id is identical to the original candidate patch. The original regression test failed on `aad424e` before implementation; the preserved output is [import-boundary-prefix-aad424e.txt](content-rendering-boundaries-85899ca/import-boundary-prefix-aad424e.txt).

## Delivered boundary

- `components/slides/content.tsx` now contains only classic/graphic reading components. Its closure contains no draft store, properties panel, media library, gesture overlay, or editor commands.
- `components/slides/editor-index.ts` is reachable from the deck editor, not from player, projector, or host. It preserves the required editor contract for every question plugin.
- `ContentEditorLoader` dynamically imports `content-editor.tsx` only when the Content editor is mounted. Loading, localized failure, and successful Retry are covered in a real browser.
- Module resolution is scoped by `slideId` and an active-request guard. A delayed chunk for slide A cannot render after slide B or a question becomes active.
- Thumbnails and public surfaces continue to share `GraphicContentView` and `ContentGraphicRenderer`; no editor is instantiated per tile.
- The logical 1600×900 transform, clipping, paint order, media resolver, and classic 1280×720 composition are unchanged.

This is deliberately **not** a complete split of every slide registry. Existing question modules still combine reading and editing and therefore retain their historical draft-store imports. The specification allows limiting this PR to Content when a complete registry split would require rewriting question plugins.

## Import-graph evidence

The repeatable guard is `node --test scripts/content-rendering-boundaries.test.mjs`. It uses the TypeScript AST, follows local static imports and literal dynamic imports, and excludes type-only imports. Four tests pass on the integrated candidate.

[import-inventory.json](content-rendering-boundaries-85899ca/import-inventory.json) records every reached local path. Counts below are graph counts, not bundle-module counts.

| Entry | Local modules | Literal dynamic modules |
| --- | ---: | ---: |
| Player | 40 | 0 |
| Projector | 41 | 0 |
| Host | 39 | 0 |
| Deck editor | 81 | 1 |
| Content reading closure | 11 | 0 |
| Editor renderer | 57 | 1 |

The original public Content path reached `GraphicPresetPicker`, `GraphicPropertiesPanel`, `ImagePropertiesPanel`, `useGraphicCommit`, the media-picker modules, and `graphic-editing`. Those Content author paths are absent from the integrated player, projector, and host graphs, statically and dynamically.

The following residual paths remain in all three public graphs **through existing question editors**, not through Content:

- `apps/web/src/components/slides/editor.tsx`
- `apps/web/src/lib/deck-draft-context.tsx`
- `apps/web/src/lib/deck-draft-store.ts`
- `apps/web/src/lib/editor-commands.ts`

They are documented residual scope and must not be reported as removed player dependencies.

## Executed verification

On exact candidate code `85899cac3455c596da95c464a399d2ac3ae198ed` and base `c8a477b352a7180d2947e4551fbf17a5d5a6f995`:

- `pnpm test`: **37 script, 324 shared, and 436 web tests passed**.
- `pnpm typecheck`, `pnpm i18n:check`, `pnpm lint`, and semantic naming passed.
- `pnpm audit:external`: 489 files scanned, zero external runtime references.
- `pnpm build`: passed independently on the exact base and candidate.
- Targeted Playwright Chromium: **33/33 passed in 2.4 minutes**, covering Content creation/conversion/editing, eight handles, off-plan geometry, viewport and responsive layouts, grid invalidation, frozen media sessions, existing questions, projector layout, and the new boundary scenarios. See [e2e-chromium-85899ca.txt](content-rendering-boundaries-85899ca/e2e-chromium-85899ca.txt).
- One concurrent lint invocation was killed by the operating system with exit 137 while two builds and the full tests were running. The standalone rerun completed successfully; no lint diagnostic was reported.

## Browser evidence

[browser-public.json](content-rendering-boundaries-85899ca/browser-public.json) and [browser-editor.json](content-rendering-boundaries-85899ca/browser-editor.json) contain the raw local-run results.

- Player: 108 ms from Join activation to the first visible graphic in this single local run.
- The same 14 JavaScript resources were present before and after graphic display; no additional JavaScript request occurred.
- Recorded transfer total: 311,263 bytes before and after display. Last recorded JavaScript response end: 58.7 ms.
- First observed graphic sample at 277.6 ms already contained `Presentation titleSupporting subtitle`; no empty-first-frame sample was observed in the successful run.
- No Content author chunk was downloaded by player or projector.
- Editor: the author chunk loaded on demand; a deliberately delayed chunk did not render the previous slide; an aborted chunk produced the localized fallback; Retry then rendered the correct slide.

These are local loopback Chromium observations, not a cold-mobile benchmark, a physical-device result, or proof of a universal timing improvement. No base-versus-candidate browser timing claim is made.

## Initial-route bundle comparison

`scripts/player-bundle.mjs` measured the deduplicated `/layout` plus route manifest JavaScript after independent production builds. Dynamic imports are excluded from these initial-route totals; the browser test above separately checks actual deferred requests.

| Route | Base gzip | Candidate gzip | Delta |
| --- | ---: | ---: | ---: |
| `/play` | 309,966 B | 300,088 B | **−9,878 B / −3.19%** |
| `/s/[pin]` | 317,687 B | 307,810 B | −9,877 B / −3.11% |
| `/host/[pin]` | 314,069 B | 304,187 B | −9,882 B / −3.15% |
| `/presentations/[id]` | 318,819 B | 311,532 B | −7,287 B / −2.29% |

For `/play`, raw JavaScript changed from 1,050,320 B to 1,014,508 B (`−35,812 B`, `−3.41%`) and Brotli from 267,622 B to 259,371 B (`−8,251 B`, `−3.08%`).

Raw evidence: [base report](content-rendering-boundaries-85899ca/player-bundle-base-c8a477b.json), [candidate report](content-rendering-boundaries-85899ca/player-bundle-85899ca.json), and [comparison](content-rendering-boundaries-85899ca/player-bundle-comparison.md). No arbitrary byte budget or universal performance threshold is inferred.

## Limits and rollback

- V2 shared contracts are present in the integrated base, but V2 surface rendering, V2 conversion history, frozen multi-media relations, and production activation remain separate work.
- Existing question-engine data, scoring, timers, option order, and interactions were not rewritten.
- No physical device, Safari/WebKit, production deployment, or cold-mobile measurement was performed.
- Roll back by reverting candidate code `85899cac3455c596da95c464a399d2ac3ae198ed`. This restores the previous static Content editor entry and requires no data migration. Compatible V1/V2 document readers must be retained.

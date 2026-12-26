# Graphic V2 surface-reader acceptance

## Identification

| Item | Value |
| --- | --- |
| Integrated base | `c5dc3626cbfbc1d0c5369e4601412533e7ccb9c2` |
| Candidate production code | `470317ea2aff64ed132102353248554b0253eba4` |
| Environment | Node `v22.24.0`, pnpm `12.23.0`, Next.js `15.5.29`, Playwright `1.66.0` |
| Scope | V2 reading on editor, projector, player, and thumbnails; no migration, new dependency, production flag, V2 writing, conversion history, or V2 session launch |

This report records the rebased branch on the integrated selection-handle, shared-document, and content-rendering-boundary contracts. It supersedes the pre-rebase measurements; the original regression-prefix logs are retained unchanged.

## Delivered reading behavior

- `GraphicContentView` and slide-tile classification now use `currentGraphicDocument`. Valid V2 documents render instead of taking the unsupported-format fallback; malformed and opaque future documents retain that fallback.
- The editor draft-stage fallback also recognizes the V1/V2 union, so a valid V2 is not replaced by an older valid V1 snapshot.
- V1 retains its historical image-family/text-family paint order.
- V2 DOM order follows `readingOrder` for accessible reading. Computed CSS `z-index` values follow `elementOrder` and are the only visual-depth authority. No `zIndex` is persisted.
- Text and image wrappers apply stored V2 rotation around the center of the unrotated `rect`. The logical 1600×900 scale, media crop, and single plan clip are unchanged.
- A valid V2 is read-only in the deck editor. The stage and thumbnails render it, while the properties panel keeps the localized unsupported-editing message and no gesture overlay or object editor is mounted.
- V2 writing, conversion history, and presentation remain guarded until frozen multi-media relations and their write/history prerequisites are delivered.

## Regression evidence

Before implementation, the new tests failed as intended:

- Four V2 renderer cases failed because DOM followed paint order rather than `readingOrder` and had no computed depth/rotation.
- A valid V2 tile was classified `graphic-unsupported` instead of `graphic-content`.
- After correcting the test JSX runtime setup, all four `GraphicContentView` surface cases returned the unsupported-format message instead of V2 content.

Initial output is preserved in [regression-prefix-renderer-tile.txt](graphic-v2-surface-readers-470317e/regression-prefix-renderer-tile.txt) and [regression-prefix-view.txt](graphic-v2-surface-readers-470317e/regression-prefix-view.txt). The initial view-test React runtime issue was corrected before the functional failure was recorded.

After implementation, **24 targeted renderer/view/tile tests passed**, including all four surfaces, independent reading/paint orders, center rotation, and a 4:3 viewport. The integrated full suite subsequently passed with those tests included.

## Executed verification

On the integrated tree containing production code `470317ea2aff64ed132102353248554b0253eba4`:

- `pnpm test`: **37 script, 324 shared, and 445 web tests passed**. See [test-integrated.txt](graphic-v2-surface-readers-470317e/test-integrated.txt).
- `pnpm lint`: passed. See [lint-integrated.txt](graphic-v2-surface-readers-470317e/lint-integrated.txt).
- `pnpm typecheck`, `pnpm i18n:check`, `pnpm audit:external`, and semantic naming passed. The external audit scanned 502 files and found zero external runtime references. See [static-checks.txt](graphic-v2-surface-readers-470317e/static-checks.txt).
- Independent production builds passed on exact base `c5dc3626cbfbc1d0c5369e4601412533e7ccb9c2` and exact candidate code `470317ea2aff64ed132102353248554b0253eba4`. See [base build](graphic-v2-surface-readers-470317e/build-base-c5dc362.txt) and [candidate build](graphic-v2-surface-readers-470317e/build-code-470317e.txt). An initial concurrent base build was killed with `SIGKILL`; the recorded standalone retry passed without source changes.
- Final targeted Playwright Chromium: **34/34 passed in 1.2 minutes** against the production server built from exact candidate code. This includes the final capture-enhanced V2 scenario and both rendering-boundary scenarios. See [e2e-chromium-470317e.txt](graphic-v2-surface-readers-470317e/e2e-chromium-470317e.txt).

## Browser and visual evidence

The isolated browser scenario injects a no-media V2 directly into the test database; it does not create a production document or enable a flag. It proves:

- Editor and thumbnail/grid reading with no `decks.updateSlide` request.
- DOM reading order `title → text → image`, computed depth `2 / 0 / 1`, and inline 45°/30° rotations.
- Rotated title bounds inside the plan, preserved speaker note, no gesture targets, and no object-properties editor.
- Present displays the existing localized unsupported-launch message and creates zero sessions.

Final captures were visually inspected at `test-results/content-graphic-acceptance/v2-readers/editor-16x9.png` and `editor-4x3.png`. The title is visibly rotated inside the plan, the 16:9 plan remains centered and undistorted in the 4:3 viewport, and no editing handles or property controls appear. The CI workflow uploads this directory as `content-graphic-acceptance-<shard>`; captures are intentionally not committed to production documentation. [visual-review.txt](graphic-v2-surface-readers-470317e/visual-review.txt) records the inspection.

Player and projector adapters are covered by server-rendered tests on every surface. A live V2 session is intentionally not presented because frozen multi-media relations remain out of scope. No physical-device, Safari/WebKit, or production claim is made.

## Initial-route bundle comparison

Independent production builds used `scripts/player-bundle.mjs` on exact integrated base and candidate SHAs.

| Route | Base gzip | Candidate gzip | Delta |
| --- | ---: | ---: | ---: |
| `/play` | 300,089 B | 300,232 B | **+143 B / +0.05%** |
| `/s/[pin]` | 307,810 B | 307,954 B | +144 B / +0.05% |
| `/host/[pin]` | 304,190 B | 304,334 B | +144 B / +0.05% |
| `/presentations/[id]` | 311,533 B | 311,675 B | +142 B / +0.05% |

For `/play`, raw JavaScript increased by 405 B (`+0.04%`) and Brotli by 157 B (`+0.06%`). This small measured increase is retained rather than omitted. Raw evidence: [base](graphic-v2-surface-readers-470317e/player-bundle-base-c5dc362.json), [candidate](graphic-v2-surface-readers-470317e/player-bundle-470317e.json), and [comparison](graphic-v2-surface-readers-470317e/player-bundle-comparison.md).

## Limits and rollback

- Frozen multi-media references, V2 conversion and restoration history, V2 session launch, production activation, and later free-object tools remain separate work.
- No production V2 document was created and no production flag was changed.
- Roll back by reverting `470317ea2aff64ed132102353248554b0253eba4`. Valid V2 documents return to the previous unsupported-surface fallback; no data migration is required and stored V2 JSON must not be stripped.

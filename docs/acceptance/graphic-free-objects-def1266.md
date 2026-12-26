# Graphic free-object acceptance

## Identification

| Item | Value |
| --- | --- |
| Integrated `dev` base | `802d133b4dd58c601f0b21feaa99b2ec95c7c500` |
| Candidate production code | `def12664fd2f2bd61cfae808825116519c0f42d0` |
| Exact bundle comparison base | `802d133b4dd58c601f0b21feaa99b2ec95c7c500` |
| Environment | Node `v22.24.0`, pnpm `12.23.0`, Next.js `15.5.29`, Playwright `1.66.0`, Chromium, native PostgreSQL on loopback |
| Scope | Blank V2 composition, independent text/image zones, object ordering, existing history and media relations, localized limits, verification, and documentation |

This is local candidate evidence. It is not a GitHub Actions, production, VPS, physical-device, or Safari/WebKit claim. No migration, dependency, production flag, or automatic merge was added.

## Delivered behavior

- Blank composition is offered behind `CONTENT_GRAPHIC_V2_WRITES_ENABLED`; classic Content creation and the Title, Text and image, and Quote V1 shortcuts remain unchanged. The flag remains false by default and subordinate to the existing graphic/media prerequisites.
- Text, described-image, and empty-image insertion use pure shared operations and the latest targeted `DeckDraftStore` snapshot. Text creation and typing are separate history actions; Chinese IME composition remains one subsequent action. Image picker cancellation causes no document write.
- Text starts at 640×120 and empty images at 640×360. Described images preserve source ratio within 800×500 and role minimums. Initial centering, exact-overlap cascade, six-position bound, paint/reading order insertion, and duplicate placement are deterministic.
- Duplication reserves a fresh ID and Redo reuses it. Replacement preserves target geometry, rotation, depth, and fit while resetting focal and alt. Remove file retains the zone; object deletion never deletes the library `Media` row. Recenter preserves size/rotation and emits no command for a no-op.
- Empty text stores no fake text and does not intercept pointers. A selected empty text/image zone has an editor-only localized placeholder; an empty image remains clickable for import. Empty zones stay transparent in projection.
- The 32-element and eight-image-zone limits disable the relevant desktop/mobile controls with localized reasons in English, French, German, and Simplified Chinese. Obsolete V2 read-only messaging was removed.
- Existing `CommandHistory`, transactional slide writes, per-element relations, frozen sessions, and compatible readers remain the only persistence paths. Picker abort/generation guards prevent late association with a deleted or newly selected target.

## Executed verification

On the candidate code tree:

- `pnpm test`: **37 script, 333 shared, and 458 web tests passed**. See [test-def1266.txt](graphic-free-objects-def1266/test-def1266.txt).
- `pnpm typecheck`, `pnpm lint`, `pnpm i18n:check`, and `pnpm audit:external` passed. The external audit scanned **511 files** and found zero external runtime references. Exact-base semantic naming also passed. See [static-checks-def1266.txt](graphic-free-objects-def1266/static-checks-def1266.txt) and [naming-def1266.txt](graphic-free-objects-def1266/naming-def1266.txt).
- `pnpm build` passed with Next.js `15.5.29`. See [build-def1266.txt](graphic-free-objects-def1266/build-def1266.txt).
- A combined real-PostgreSQL Chromium run passed **22/22 scenarios in 1.8 minutes**, covering the new free-object scenarios, V2 media/readers, direct/numeric editing, invalid numeric drafts, viewport geometry, projection, and responsive/grid behavior. See [e2e-combined-def1266.txt](graphic-free-objects-def1266/e2e-combined-def1266.txt).
- After adding explicit late-import coverage and the editor capture, the free-object spec passed **4/4 scenarios in 45.1 seconds**. See [e2e-free-objects-def1266.txt](graphic-free-objects-def1266/e2e-free-objects-def1266.txt).
- Playwright list/shard verification found **182 test/project cases**, distributed **61/61/60**. This is a list-only union check, not full local browser execution; see [e2e-shards-def1266.txt](graphic-free-objects-def1266/e2e-shards-def1266.txt).

## Composition, history, and relation proof

The browser scenario built three texts, two described images, and one empty zone: six elements and two media relations. Duplicating one image produced seven elements and three relations over two distinct `Media` rows. Replacing only the copy preserved its rectangle and fit, reset focal/alt, and retained three relations. Three Undo and three Redo operations restored exact graphic JSON, IDs, and `SlideMediaReference` snapshots at every step. Speaker notes survived, and reload plus projection retained numeric geometry and media state.

Further scenarios proved zero `decks.updateSlide` requests on picker cancellation, exact restoration after deleting the last object, relation removal without `Media` deletion, localized capacity reasons, and no late object/write after deleting the target slide during a delayed import. Shared unit tests cover blank creation, ratio sizing, cascade/order, linked-quote cleanup, fresh IDs, no-op recenter, and both limits. The V2 IME test proves creation, composition, Undo, and Redo remain distinct and exact.

## Browser and visual evidence

Final captures remain at:

- `test-results/content-graphic-acceptance/free-objects/editor.png`
- `test-results/content-graphic-acceptance/free-objects/composition.png`

At 1600×900, editor inspection confirmed three left-aligned text zones, three visible photos on the right, the selected empty-image frame and localized invitation, eight gesture handles, contextual object actions outside the global header, properties, and speaker notes. No control overlap or clipping was visible. Projector inspection confirmed the same three texts and three ready photos, a transparent empty zone, and no editing/gesture controls. See [visual-review.txt](graphic-free-objects-def1266/visual-review.txt). PNGs are not copied into production documentation directories.

## Initial-route bundle comparison

Independent production builds of exact base `802d133` and candidate `def1266` used `scripts/player-bundle.mjs` with Node 22 and Next.js 15.5.29.

| Route | Base gzip | Candidate gzip | Delta |
| --- | ---: | ---: | ---: |
| `/play` | 300,599 B | 302,201 B | **+1,602 B / +0.53%** |
| `/s/[pin]` | 308,320 B | 309,920 B | +1,600 B / +0.52% |
| `/host/[pin]` | 304,698 B | 306,297 B | +1,599 B / +0.52% |
| `/presentations/[id]` | 312,052 B | 320,238 B | +8,186 B / +2.62% |

For `/play`, raw JavaScript increased by 6,893 B (`+0.68%`) and Brotli by 1,422 B (`+0.55%`). The three non-editor routes have the same raw delta, isolating a shared runtime/catalog effect; the additional editor-route delta is where the authoring code is reachable. This is route-level attribution only: source maps were unavailable for every analyzed chunk, so the module comparison contains no invented source attribution. No new runtime dependency was added and no experimental warning threshold was crossed.

Raw evidence: [base](graphic-free-objects-def1266/player-bundle-base-802d133.json), [candidate](graphic-free-objects-def1266/player-bundle-def1266.json), [comparison](graphic-free-objects-def1266/player-bundle-comparison.md), and [module-attribution limits](graphic-free-objects-def1266/player-bundle-modules-comparison.json).

## Limits and rollback

- Full three-shard GitHub E2E, merged-report verification, load tests, and deployment remain for CI; no successful result is claimed here.
- No production/VPS flag, production document, public endpoint, or automatic purge was added or activated.
- Chromium touch is emulated where applicable; physical devices and Safari/WebKit remain untested.
- Roll back V2 writes by disabling `CONTENT_GRAPHIC_V2_WRITES_ENABLED` and, when rolling back the application, retain compatible V2 readers. Preserve additive relations, frozen rows, media records/bytes, and existing V1 editing prerequisites. Do not strip `graphic`, delete relations, or restore a parser that silently removes unknown fields.

A condensed record is preserved in [verification-summary.txt](graphic-free-objects-def1266/verification-summary.txt).

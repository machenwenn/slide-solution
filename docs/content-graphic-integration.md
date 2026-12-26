# Content graphic integration

## Integrated contracts

The implementation combines structured graphics, protected media, and editor-only gestures without exposing delivery labels in runtime APIs:

- The structured graphic model supplies `contentGraphic.createGraphicPreset`, `validateGraphic`, `getElementConstraints`, `extractPlainText`, `invertTextImageColumns`, and `ContentGraphicRenderer`. Its resolver requires `{ assetId, width, height, mime, url }`.
- The media service supplies `MediaImportService.importMedia`, `getOwnedMediaDescriptor`, `authorizeMediaRead`, and transactional Prisma stores. Import and reading routes are disabled by default.
- The gesture overlay supplies `GraphicGestureOverlay`, logical rectangles, controlled previews, and one commit per completed gesture. It has no slide-model or store dependency.

Exact base SHAs and delivery evidence are preserved in [the integrated acceptance report](acceptance/content-graphic-acceptance/VERIFICATION.md).

## Versioned graphic documents

- `validateGraphic` remains the strict GraphicContentV1 validator. `validateGraphicDocument` and `currentGraphicDocument` read the exclusive V1/V2 union; a malformed V2 document is rejected as V2 and never falls through to the opaque future reader.
- GraphicContentV2 stores `rotation` on each text or image element, normalized to `[0, 360)`, with the unrotated `rect` and center pivot. It has no DOM, screen, matrix, temporary URL, selection or hover state. `elementOrder` is the paint authority from bottom to top; `readingOrder` independently stabilizes accessible reading and derived legacy fields.
- V2 accepts empty compositions and repeated roles, with at most 32 elements and eight image zones, including empty zones and repeated asset IDs. Both orders contain every element key exactly once. Record keys match element IDs, geometry retains the V1 technical bounds, and older dimensions below manipulation minimums remain readable.
- `convertGraphicV1ToV2` copies IDs, rectangles, rich text, styles, fit, focal values, background and asset IDs without mutation. It initializes rotation to zero, uses the actual V1 paint order for `elementOrder`, preserves the historical order in `readingOrder`, and records `originPreset`. Converted quotes receive an explicit two-ID link; constraints use that link instead of applying it to newly added text.
- V2 derives `title` from the first title-role text in `readingOrder`, or preserves the historical quote attribution when `originPreset` is `quote`. Other texts form `body` in reading order. The existing 200/5000 bounds are enforced without truncation. `graphicMediaReferences` returns every non-null `(elementId, assetId)` pair in paint order, including repeated assets and excluding empty zones.
- Opaque versions are restricted to integers from 3 through 1000 and retain the existing depth, node and string bounds. They remain preserved but unsupported by current editors and presentation.
- `CONTENT_GRAPHIC_V2_WRITES_ENABLED` is false by default and is subordinate to `GRAPHIC_WRITES_ENABLED`, `MEDIA_API_ENABLED`, `MEDIA_STORAGE_PERSISTENT` and an absolute `MEDIA_STORAGE_DIR`. Valid V2 documents are readable on every surface. V2 writes, V2 history restoration and V2 presentation remain refused until frozen multi-media snapshots and the write/history prerequisites are deployed. This delivery creates no V2 production document and requires no migration.

## Interface adaptations

- The structured graphic model imported `assetIdSchema` from `document-v1`. Using it directly from the content variant would create a module cycle. The schema now lives in `asset-id.ts` and is re-exported by `document-v1`; its public name and validation are unchanged.
- The media byte response did not expose the normalized dimensions required by the graphic renderer. The integration adds an authorized `HEAD` handler and `X-Media-Width` / `X-Media-Height` headers. `HEAD` and `GET` share the same authorization function; no descriptor or byte access is public without the existing owner/session grant.
- `Slide.imageId` joins the existing slide data mutation channel. Graphic data and image identity are written, acknowledged, restored, and undone together with one slide version.
- Graphic writes require `GRAPHIC_WRITES_ENABLED=true` together with `MEDIA_API_ENABLED=true`, `MEDIA_STORAGE_PERSISTENT=true`, and an absolute `MEDIA_STORAGE_DIR`. The default is read-only.

## Compatibility and rollback

Current graphics are validated by the structured graphic validator. `title` and `body` are derived deterministically from structured text and must agree with it; over-bound derivations are refused rather than truncated. A current graphic image asset and `Slide.imageId` must match. A legacy `imageId` without `graphic` remains valid.

A future numeric graphic version above 2 is preserved for reading and receives a localized unsupported-format message. Server transitions refuse to rewrite it or present it. V2 is readable on every surface but remains non-writable and non-presentable until its frozen media and write/history prerequisites are active. Existing graphics also refuse removal except for the explicit `graphicConversionUndo` transition sent by the draft store while graphic writes are enabled; old clients cannot strip the field through an ordinary update. Disabling `GRAPHIC_WRITES_ENABLED` preserves existing readers and legacy editing. Rollback must not strip `graphic` or restore a parser that silently removes unknown fields.

## Creation and voluntary conversion

- The existing Add slide modal keeps its direct Content action. An adjacent Graphic models action opens localized previews for Title, Text and image, and Quote, with a Back action that writes nothing. Selection creates fresh element identifiers and sends the initial content in the same idempotent `addSlide` operation. Initial data and image identity are content-only; other slide types keep their existing defaults.
- Every preset supports empty and whitespace text. Text and image can be created and presented with a transparent empty image zone; no media request is made for a null asset. Present and `sessions.create` still refuse a graphic/`Slide.imageId` mismatch, unavailable referenced media, and unsupported formats with a localized explanation.
- Legacy content has a voluntary conversion picker with real previews. Opening, previewing, backing out, and changing slides do not write. A confirmed conversion closes the current history group and makes one store change, preserving title, body, notes, and any compatible image reference while setting the content duration to null. Existing images are accepted only by Text and image; incompatible choices leave the original untouched.
- Conversion Undo and Redo each restore one complete business snapshot with a null content duration. The store tracks the confirmed graphic state and marks only graphic-to-legacy conversion Undo for the server guard. Data, image identity, notes, and the slide version remain in their existing transactional channels.
- CI integration and Playwright servers opt into graphic writes with isolated absolute `/tmp` media directories. This is test-only activation; production and local defaults remain disabled.

## Reading and author boundaries

- `components/slides/content.tsx` contains only reading adapters and shared static content. Its import closure excludes the draft store, properties, media library, gesture overlays, and editor commands. Player, projector, host, and thumbnails share this reading path without mounting an editor per surface or tile.
- `components/slides/editor-index.ts` is an author-only adapter used by the deck editor. Content editor code lives in `content-editor.tsx` and is dynamically imported by `ContentEditorLoader` only when mounted. Question plugins retain their required editor contracts and existing implementations.
- The loader scopes resolution to the active `slideId` and invalidates late completions. Localized loading and failure messages are available in all four catalogs; Retry reloads the failed author module without changing the draft. Browser evidence covers delayed resolution, rapid slide changes, failure, and Retry.
- The graphic renderer retains the single logical 1600×900 scale and plan clipping. Classic content retains its independent 1280×720 composition. Surface media URLs still come only from the authorized resolver.
- Existing question modules still reach the draft store through their editors. This is residual scope, not a claim that every slide registry has been split. The repeatable AST guard and exact-path inventory are preserved in [the rendering-boundary acceptance report](acceptance/content-rendering-boundaries-85899ca.md).

## Versioned surface reading

- `GraphicContentView` and slide-tile classification use `currentGraphicDocument`, so valid V1 and V2 documents render on editor, projector, player, and thumbnail surfaces. Malformed and opaque future documents retain the localized unsupported fallback. The editor's draft-stage fallback also recognizes the union instead of replacing a valid V2 with an older V1 snapshot.
- V2 DOM order follows `readingOrder` for accessible reading. Computed CSS `z-index` values follow `elementOrder` and are the only visual-depth authority; no `zIndex` is stored. V1 retains its historical family paint order.
- Stored V2 rotation is applied to text and image wrappers around the center of the unrotated rectangle. The logical 1600×900 scale, media cropping, and single plan clip are unchanged. Server-rendered tests cover all four surfaces and both 16:9 and 4:3 viewports.
- A valid V2 is read-only in the deck editor: the stage and thumbnails render it, while the properties panel keeps the localized unsupported-editing message and no gesture overlay or object editor is mounted. Opening, grid navigation, and thumbnail reading produce no draft mutation and preserve speaker notes.
- V2 writing, conversion history, and presentation remain guarded until frozen multi-media relations are delivered. The browser proof injects a no-media V2 only in the isolated test database, verifies reading, and confirms that Present creates no session. No production flag is activated. See [the V2 surface-reader acceptance report](acceptance/graphic-v2-surface-readers-470317e.md).

## Direct editing and properties

- The gesture overlay is mounted only in the deck editor. A fixed portal is clipped to the measured central workspace, while a separate plan layer limits background and unselected targets to the renderer's real displayed rectangle. The active outline and eight resize handles remain usable outside the plan without exposing artwork outside it. Horizontal and vertical scales are converted independently, and resize deltas start at `pointerdown` so off-center grabs do not jump. Pointer and keyboard previews stay in temporary rectangles and reach the store only once on commit. Projector and player never mount the overlay.
- Structured text editing preserves segment styles outside the edited range and supports accents, Chinese, emoji, newlines, and IME composition. No HTML is persisted. Font size, color, alignment, bold, italic, and logical rectangle fields use the same store commit path as gestures. Invalid numeric drafts remain visible but are not sent; the stage keeps the last valid rendering.
- History keys include object id and field, so typing in separate objects or properties does not merge. Selection changes close the group. Quote pointer movement includes attribution, while numeric fields act on the selected object individually. The existing global Undo/Redo queue remains the only replay path. Mobile properties open from the selected object and returning to Preview preserves that selection.
- Text retains natural wrapping and may visibly overflow its logical rectangle without warnings, automatic resizing, sequential measurement, or a launch guard. The displayed 1600×900 plan clips only pixels outside its boundary. Empty objects remain in the document and selectable through the native object selector.

## Free geometry and layers

- Rectangles may have negative coordinates, lie wholly or partly outside the plan, and exceed 1600×900. Validation retains finite values, positive dimensions, and explicit technical bounds of ±1,000,000 logical coordinate units and 100,000 logical dimension units. Gestures and numeric fields retain role-specific manipulation minimums. Former surface and column zones no longer confine movement or resizing.
- Geometry uses the actual DOM rectangles for the plan and central workspace, including their real heights. Resize, ancestor scroll, panel/origin changes, window focus, `visualViewport` changes, and CSS transitions or animations schedule frame-coalesced measurements with complete listener cleanup. Graphic stages reserve a 24 CSS pixel editing gutter while preserving the 16:9 ratio. A viewport change during a gesture cancels the temporary preview without writing, and changing slides clears selection, editing and pending picker state.
- A shared ordering helper paints images first and text second, preserving `elementOrder` within each family; hit testing traverses the reverse order. Empty text remains visible but does not intercept pointers. The compact native selector provides keyboard and touch access to empty, covered, and off-screen objects.
- Numeric rectangle fields and Recenter modify only the selected object. Recenter preserves dimensions and content, uses `x=(1600-width)/2` and `y=(900-height)/2` even for negative results, and creates one reversible command. Quote gestures remain grouped by default. The column-inversion UI is removed; its shared transformation and old `imageSide`/position reading remain available for compatibility.
- Older validators can reject newly allowed off-plan geometry. Application rollback must retain this compatible reader and must not restore surface/column validation or strip `graphic`.

## Edge-to-edge preview and projection

- Graphic editor surfaces share the classic outer frame (`rounded-card`, 1px `border-line`, white background and card shadow), with no padding or intermediate 1280×720 transform inside the graphic content box. The renderer owns the single logical 1600×900 scale; classic slide types retain their existing 1280×720 reference composition inside the same frame.
- Live graphic projection uses an absolute `inset: 0` visual layer with no margin, padding, or scrollbar. Connected counts, answer counts, timers, QR/PIN, reactions, and locked messages are overlays and never resize the plan. Other slide types and the lobby keep their existing layouts.
- The renderer paints `graphic.background` across the full available viewport and centers the complete plan with `s = min(W/1600, H/900)`. Proven origins are `(0,0)` at 1920×1080, `(0,96)` with a 1024×576 plan at 1024×768, and `(320,0)` with a 1920×1080 plan at 2560×1080. The plan mask remains active in every format.

## Content duration

- Classic and graphic content have no duration field, validation, history entry, countdown, automatic lock, or automatic advance. Slide-list duration badges are hidden for content even when an old row still contains a value.
- Legacy content durations remain readable without a write on open. Runtime room construction and the session machine ignore them. Creation, conversion, update, single restore, group restore, and Undo/Redo writes normalize content to `timerSeconds = null`; historical `SessionSlide` rows are never rewritten.
- Quiz timers and their 5–300 second rules are unchanged. Poll, word cloud, and open text also remain timed under the existing rules and are flagged for separate product arbitration rather than changed by this integration.

## Image import and association

- The image panel opens one native, portaled dialog with only Upload and My images. The main action always starts on Upload, and other image edit requests open the same dialog. Upload alone sends multipart bytes through the media import route; My images reuses an authorized descriptor and asset id without an upload, a new Media row, or another quota charge. File retry, cancellation, slide/object changes, close, and unmount invalidate earlier work through abort and generation/target guards. A response is applied only after re-reading the latest slide from the store, so it cannot overwrite newer edits or attach to another target. Failures are localized and upload retry uses the same idempotency key.
- Normalized dimensions and MIME use a 128-entry LRU isolated by surface, PIN, slide, session, and asset id. Owner editor and thumbnail reads for the same slide share simultaneous metadata lookups, and thumbnails can reuse the editor descriptor without sharing public PIN/session contexts. Only descriptors are cached, never bytes or reusable authorized URLs; explicit identity cleanup invalidates entries, thumbnail unmount does not evict editor descriptors, and transient failures are not cached. Media GET authorization remains mandatory. Both picker sources converge on one association that updates structured `assetId` and `Slide.imageId` through one store mutation and one server transaction/version, with target-deck and media-owner rights rechecked. Choosing the current asset closes with zero writes. Import and association promises join the existing operation coordinator, while Present and Back flush accepted draft saves before navigating.
- Alt text and contain/cover are structured edits. New imports and replacements preserve geometry and fit, clear the previous alt text, and center the stored focal point at `(0.5, 0.5)`. Existing focal values remain readable and drive the internal legacy cover-crop calculation, but focal editing, markers, shortcuts, and temporary-preview plumbing are removed. Undo and Redo restore the exact previous asset and properties. The secondary Remove image button sits immediately below Import/Replace outside the dialog; it sets only structured `assetId` and `Slide.imageId` to null in one reversible command, preserves the object rectangle, and never calls DELETE, removes a file, or changes quota. Empty zones remain transparent and launchable.
- With graphic writes disabled, object selection and personal-library browsing remain read-only: mutation controls and drop are disabled, library cards cannot associate, no document save occurs, and existing images remain launchable. The dialog traps Tab, blocks editor history shortcuts, closes on Escape/backdrop, and remains visible when responsive layout hides the properties aside.
- The media lifecycle smoke now runs in CI alongside the graphic smoke. It covers atomic files, concurrent idempotency, EXIF normalization, formats and bounds, cross-account refusal, frozen session media, deck deletion, and historical reads.

## Transparency and read recovery

- Image containers and placeholders have no opaque gray background. Contain-mode bands and transparent PNG pixels reveal the actual graphic background, while cover retains its local mask. The import pipeline preserves the alpha channel; browser proofs sample the rendered pixels rather than only inspecting classes.
- Empty, loading, ready, and actual read-error states are distinct. A read error never clears structured `assetId` or `Slide.imageId`; voluntary removal alone produces the empty state. The editor offers a localized Retry image loading action above the gesture portal, while projector and player retain the passive localized fallback and remain operational during a live read incident.
- Legacy off-center cover values, replacement Undo/Redo, transparent overlap, and gesture alignment after panel, resize, 125% zoom, and mobile rotation changes are covered without persistence writes during those viewport changes.

## Session activation and historical media

- `sessions.create` deduplicates non-null image IDs and loads them in one owner-scoped transaction query, with no Media query for an empty list. Single and grouped reads share the same pure owner/record/descriptor validation. Missing, pending, incomplete, or another owner's media returns `MEDIA_LAUNCH_UNAVAILABLE`; the editor translates it and no session row survives. After the capture trigger runs, the same transaction verifies the frozen row count, exact source-slide media identity, and `SessionSlide.imageId = mediaId`, rolling back an incomplete snapshot.
- Live rooms are rebuilt from `SessionSlide`, never by reading the current deck to recover an old photo. Public byte authorization requires the current frozen slide, PIN, running phase, and optional exact session id. Historical host authorization requires the authenticated host and exact session id, including after source deck deletion or PIN reuse. Reconnect and a fresh browser opening reuse the frozen graphic and original asset rather than a replacement.
- Metadata resolution and byte loading report availability separately. A missing file, denied read, or failed byte request displays the localized unavailable-media message while the remaining graphic and host controls stay operational. Ended sessions deny public bytes but retain authorized historical host reads.
- Activation requires migrations `20261223040000_media_ownership_and_session_retention`, `20261223050000_media_import_operations`, and `20261225230000_media_import_reservations`, the attested persistent volume and permissions, and `GRAPHIC_WRITES_ENABLED=true`, `MEDIA_API_ENABLED=true`, `MEDIA_STORAGE_PERSISTENT=true`, with an absolute private `MEDIA_STORAGE_DIR`. The reverse-proxy body bound and timeouts must match the media import limits. See `media-storage.md` for provisioning, control commands, orphan reporting, and the coordinated database-plus-files backup/restore runbook; both artifacts must share one backup id and checksum manifest.
- Roll back only the application and disable `GRAPHIC_WRITES_ENABLED` first. Keep the additive migrations, frozen rows, media records, and reader storage available so existing graphics and historical sessions remain readable. If bytes are unavailable, readers stay up with the explicit fallback. Never strip `graphic`, erase orphaned references, or restore the old deck cascade. Production and VPS activation remain operations-owned and are not performed by these contracts.

## Legacy inventory and scale proofs

- `listMediaMetadataInventory` and `pnpm exec tsx scripts/inspect-media-inventory.mjs` provide a read-only metadata and reference-count inventory without reading files or exposing storage keys. Legacy incomplete rows are reported as-is, never assigned invented dimensions or mass-migrated; launch refuses them explicitly without a partial session.
- [media-scale-benchmark.md](media-scale-benchmark.md) records the five-repetition 10/100/500-slide comparison for no media, repeated media, and distinct media. It separates client preparation, `sessions.create`, transaction, and Host navigation median/max results, and records one typing save and one pointer-movement save per deck. The no-media 500-slide variance is retained explicitly rather than claiming a universal improvement.

## Acceptance evidence

Current contracts are documented here; dated execution evidence is kept separately:

- [Integrated graphic acceptance](acceptance/content-graphic-acceptance/VERIFICATION.md) records the early delivery history, the editor Undo/Redo race, responsive correction, visual captures, restart proof, and raw scale results.
- [Free content layout acceptance](acceptance/free-content-layout-acceptance.md) records free geometry, edge-to-edge projection, timer removal, browser matrices, and final responsibility boundaries.
- [Image picker and personal library acceptance](acceptance/image-picker-library-acceptance.md) records the two-tab picker, private library, animated GIF, cross-browser, memory, read-only, and coordinated-restore evidence.
- [Media scale benchmark](media-scale-benchmark.md) preserves the five-repetition 10/100/500-slide comparison and its before/after SHAs.

New captures stay in `test-results` and CI artifacts rather than production documentation directories. Chromium touch is emulated; physical devices, Safari, and production WebKit remain untested where stated in the reports. Automatic purging remains disabled. Current test totals and CI status are maintained in [CI reliability](ci.md), not copied into these historical reports.

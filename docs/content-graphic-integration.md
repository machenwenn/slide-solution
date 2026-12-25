# Content graphic integration

## Starting point and delivered contracts

D starts from `57ae11648294ce494262a1bb123bd72e2640be1b`, the latest green `dev` after merges A, B, and C. The specification's older reference SHA is not used as the branch base.

- A supplies `contentGraphic.createGraphicPreset`, `validateGraphic`, `getElementConstraints`, `extractPlainText`, `invertTextImageColumns`, and `ContentGraphicRenderer`. Its resolver requires `{ assetId, width, height, mime, url }`.
- B supplies `MediaImportService.importMedia`, `getOwnedMediaDescriptor`, `authorizeMediaRead`, and transactional Prisma stores. Import and reading routes are disabled by default.
- C supplies `GraphicGestureOverlay`, logical rectangles, controlled previews, and one commit per completed gesture. It has no slide-model or store dependency.

## Interface adaptations

- A imported `assetIdSchema` from `document-v1`. Using A directly from the content variant would create a module cycle. The schema now lives in `asset-id.ts` and is re-exported by `document-v1`; its public name and validation are unchanged.
- B's byte response did not expose the normalized dimensions required by A. D adds an authorized `HEAD` handler and `X-Media-Width` / `X-Media-Height` headers. `HEAD` and `GET` share the same authorization function; no descriptor or byte access is public without the existing owner/session grant.
- `Slide.imageId` joins the existing slide data mutation channel. Graphic data and image identity are written, acknowledged, restored, and undone together with one slide version.
- Graphic writes require `GRAPHIC_WRITES_ENABLED=true` together with B's `MEDIA_API_ENABLED=true`, `MEDIA_STORAGE_PERSISTENT=true`, and an absolute `MEDIA_STORAGE_DIR`. The default is read-only.

## Compatibility and rollback

Current graphics are validated by A. `title` and `body` are derived deterministically from structured text and must agree with it; over-bound derivations are refused rather than truncated. A current graphic image asset and `Slide.imageId` must match. A legacy `imageId` without `graphic` remains valid.

A future numeric graphic version is preserved for reading and receives a localized unsupported-format message. Server transitions refuse to rewrite it or present it. They also refuse to remove an existing graphic except for the explicit `graphicConversionUndo` transition sent by the draft store while graphic writes are enabled; old clients cannot strip the field through an ordinary update. Disabling `GRAPHIC_WRITES_ENABLED` preserves existing readers and legacy editing. Rollback must not strip `graphic` or restore a parser that silently removes unknown fields.

## Creation and voluntary conversion

- The existing Add slide modal keeps its direct Content action. An adjacent Graphic models action opens localized previews for Title, Text and image, and Quote, with a Back action that writes nothing. Selection creates fresh element identifiers and sends the initial content in the same idempotent `addSlide` operation. Initial data and image identity are content-only; other slide types keep their existing defaults.
- Every preset supports empty and whitespace text. Text and image can be created and presented with a transparent empty image zone; no media request is made for a null asset. Present and `sessions.create` still refuse a graphic/`Slide.imageId` mismatch, unavailable referenced media, and unsupported formats with a localized explanation.
- Legacy content has a voluntary conversion picker with real previews. Opening, previewing, backing out, and changing slides do not write. A confirmed conversion closes the current history group and makes one store change, preserving title, body, notes, and any compatible image reference while setting the content duration to null. Existing images are accepted only by Text and image; incompatible choices leave the original untouched.
- Conversion Undo and Redo each restore one complete business snapshot with a null content duration. The store tracks the confirmed graphic state and marks only graphic-to-legacy conversion Undo for the server guard. Data, image identity, notes, and the slide version remain in their existing transactional channels.
- CI integration and Playwright servers opt into graphic writes with isolated absolute `/tmp` media directories. This is test-only activation; production and local defaults remain disabled.

## Direct editing and properties

- C's gesture overlay is mounted only in the deck editor. A fixed, clipped portal aligns it with A's real displayed rectangle and converts horizontal and vertical scales independently. Pointer and keyboard previews stay in temporary rectangles and reach the store only once on commit. Projector and player never mount the overlay.
- Structured text editing preserves segment styles outside the edited range and supports accents, Chinese, emoji, newlines, and IME composition. No HTML is persisted. Font size, color, alignment, bold, italic, and logical rectangle fields use the same store commit path as gestures. Invalid numeric drafts remain visible but are not sent; the stage keeps the last valid rendering.
- History keys include object id and field, so typing in separate objects or properties does not merge. Selection changes close the group. Quote pointer movement includes attribution, while numeric fields act on the selected object individually. The existing global Undo/Redo queue remains the only replay path. Mobile properties open from the selected object and returning to Preview preserves that selection.
- Text retains natural wrapping and may visibly overflow its logical rectangle without warnings, automatic resizing, sequential measurement, or a launch guard. The displayed 1600×900 plan clips only pixels outside its boundary. Empty objects remain in the document and selectable through the native object selector.

## Free geometry and layers

- Rectangles may have negative coordinates, lie wholly or partly outside the plan, and exceed 1600×900. Validation retains finite values, positive dimensions, and explicit technical bounds of ±1,000,000 logical coordinate units and 100,000 logical dimension units. Gestures and numeric fields retain role-specific manipulation minimums. Former surface and column zones no longer confine movement or resizing.
- Geometry uses the actual DOM rectangle, including its real height. Resize, ancestor scroll, panel/origin changes, window focus, and `visualViewport` changes schedule frame-coalesced measurements with complete listener cleanup. A viewport change during a gesture cancels the temporary preview without writing.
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
- Quiz timers and their 5–300 second rules are unchanged. Poll, word cloud, and open text also remain timed under the existing rules and are flagged for separate product arbitration rather than changed by this lot.

## Image import and association

- The image panel opens one native, portaled dialog with only Upload and My images. The main action always starts on Upload, and other image edit requests open the same dialog. Upload alone sends multipart bytes through B's import route; My images reuses an authorized descriptor and asset id without an upload, a new Media row, or another quota charge. File retry, cancellation, slide/object changes, close, and unmount invalidate earlier work through abort and generation/target guards. A response is applied only after re-reading the latest slide from the store, so it cannot overwrite newer edits or attach to another target. Failures are localized and upload retry uses the same idempotency key.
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
- Activation requires migrations `20261223040000_media_ownership_and_session_retention` and `20261223050000_media_import_operations`, the attested persistent volume and permissions, and `GRAPHIC_WRITES_ENABLED=true`, `MEDIA_API_ENABLED=true`, `MEDIA_STORAGE_PERSISTENT=true`, with an absolute private `MEDIA_STORAGE_DIR`. The reverse-proxy body bound and timeouts must match B's import limits. See `media-storage.md` for provisioning, control commands, orphan reporting, and the coordinated database-plus-files backup/restore runbook; both artifacts must share one backup id and checksum manifest.
- Roll back only the application and disable `GRAPHIC_WRITES_ENABLED` first. Keep the additive migrations, frozen rows, media records, and reader storage available so existing graphics and historical sessions remain readable. If bytes are unavailable, readers stay up with the explicit fallback. Never strip `graphic`, erase orphaned references, or restore the old deck cascade. No production or VPS activation is performed by this PR.

## Legacy inventory and scale proofs

- `listMediaMetadataInventory` and `pnpm exec tsx scripts/inspect-media-inventory.mjs` provide a read-only metadata and reference-count inventory without reading files or exposing storage keys. Legacy incomplete rows are reported as-is, never assigned invented dimensions or mass-migrated; launch refuses them explicitly without a partial session.
- [media-scale-benchmark.md](media-scale-benchmark.md) records the five-repetition 10/100/500-slide comparison for no media, repeated media, and distinct media. It separates client preparation, `sessions.create`, transaction, and Host navigation median/max results, and records one typing save and one pointer-movement save per deck. The no-media 500-slide variance is retained explicitly rather than claiming a universal improvement.

## Final acceptance

The historical PR 53 report remains preserved at `recette/content-graphic-acceptance/VERIFICATION.md`, including its nested-transform correction and raw 100/500-slide results. [free-content-layout-acceptance.md](recette/free-content-layout-acceptance.md) records the final free-layout matrix: 552 unit tests, 33 Chromium graphic/collection and 27 classic scenarios, focused Firefox production and WebKit development proofs, thirteen CI-artifact captures, real process restart, privacy inspection, and the responsibility split. New captures stay in `test-results` and the CI artifact rather than production documentation directories. Chromium touch is emulated, WebKit is not claimed against the production HTTP loopback, physical devices and Safari remain untested, and automatic purging remains disabled. The historical PR 53 figure of about 10.5 s for 500 unique graphics included client validation and is not a SQL-only or directly comparable measurement; [media-scale-benchmark.md](media-scale-benchmark.md) records the current phase-specific comparison. [image-picker-library-acceptance.md](recette/image-picker-library-acceptance.md) records the subsequent two-tab picker, personal library, animated-GIF, cross-browser, memory, read-only, and coordinated-restore evidence.

## Delivery status

- Commit 1: compatible reading, derived legacy fields, media identity, write guards, authorized resolver, and renderer on editor/projector/player.
- Commit 2 (`187f0b0f259617744cbad9cc8b9b46279b01803b`): localized creation of all three presets, idempotent initial data, voluntary conversion with exact one-step Undo/Redo, and launch guards. Full CI run `51424281164` is green.
- Commit 3 (`f7cadb9f64ee79b61367f79990655bba7bedc1ac`): direct structured editing, C gestures in the editor only, object/field history, numeric properties, mobile selection, column inversion, and cached overflow launch guards. Full CI run `51431416742` is green.
- Commit 4 (`746431e2a594afb033968ecc328c49fb5efd910e`): generation-safe image import/retry/replacement, atomic media association, alt/fit/focal editing, global operation tracking, and media lifecycle CI.
- Test fix (`250ac150bdafaea889602846f2ec18e7d5279bcf`): the quote gesture assertion now uses a tight floating-point tolerance. Full CI run `51440269887` is green on this SHA, including all 145 E2E tests. The preceding run `51438521394` failed only because two equivalent subtraction orders differed by `3×10⁻¹⁴`; all seven new media scenarios passed and no check was disabled.
- Commit 5 (`01a155f6968e03f1988d2b2416a90c42039ca2e9`): launch media guards, frozen session binding proofs, reconnect/historical authorization, localized byte-failure fallback, and activation/rollback runbooks. Full CI run `51447137878` is green, including all 148 E2E tests.
- Commit 6 (`38dfef76f48c47aac14c60dac2fb8ed162429943`): responsive measurement correction, real restart proof, integrated desktop/mobile captures, socket/HTTP privacy proofs, and base/D plus graphic 100/500-slide acceptance results. Full CI run `51454256008` is green, including all 151 E2E tests.
- Free-layout lot 3 (`142b7e661ceb7376c73b1b0547586237621eacf0`): empty text/image launch, natural overflow with plan-only clipping, and atomic reversible image removal. Full CI run `51802633568` is green.
- Free-layout lot 4 (`e164369baba956e8470e72aff5519d38b9b337de`): content duration removed from editor and live playback, legacy values normalized only on the next write, and historical snapshots preserved. Full CI run `51805871005` is green.
- Free-layout lot 5 (`5343c0069dfccec8795f96880c334702dcc7c804`): edge-to-edge editor/projection, exact aspect-ratio letterboxing, and stable live overlays. Full CI run `51807972720` is green.
- Free-layout lot 6 (`9f7cf306a8fe06168f0fc41f46fc88fc0a18b692`): free off-plan geometry, real-rectangle gestures, stable paint/hit order, native object selection, individual numeric editing, and reversible Recenter. Full CI run `51810442468` is green.
- Free-layout lot 7 (`3fa8dca9e22d81a21df40d062edde4b7d64e878e`): transparent image rendering, focal-editing removal with legacy crop compatibility, centered replacements, exact media/focal Undo/Redo, and editor-only read retry. Full CI run `51813723413` is green.
- Free-layout lot 8 (`4b1dd0fd1ff98dda63247a80b2e97d8daaf11fa9`): grouped owner-scoped launch media reads, shared validation, stronger snapshot concordance, context-scoped descriptor LRU, legacy inventory, and five-repetition scale benchmarks. Full CI run `51817896167` is green.
- Free-layout lot 9 (`70b628c13ce24f6d50668a17c2edad6af0296907`): coherent collection GET/HEAD/OPTIONS responses without media listing, shared activation checks, and real route coverage. Full CI run `51819919445` is green.
- Free-layout lot 10 (`0c3a68bfe30bb8d0975237be7c32b32b5a69f22e`): final real-input, four-surface, timer/audio, slow-drop, browser, privacy, restart, and documentation acceptance. Full CI run `51825195911` is green, and its `content-graphic-acceptance` artifact contains thirteen captures. See [the final report](recette/free-content-layout-acceptance.md) for evidence and limits.

- Image library 1 (`0cf6bcf2cdcf3c9de901db2489de8c072124c47b`): private owner-scoped keyset pagination. CI `51822114797` is green.
- Image library 2 (`6899a513bc49603e9a082e9c570ed36d85ee3c37`): isolated accessible two-tab dialog. CI `51823858368` is green.
- Image library 3 (`09a16d7783b31397ef9a6b5d9ed86f4fa697b07f`): paginated personal-image grid and selection states. CI `51825321029` is green.
- Image library synchronization (`921c36c0aae7cc2079b4b3ec2aaecd215dab13b7`): merge of free-layout `dev` without regressing geometry or media contracts. CI `51829781092` is green.
- Image library 4 (`23090dc92d226d78b44ebd645c4887575ea32387`): animated GIF normalization, cumulative limits, static derivatives, and reduced-motion playback. CI `51832065709` is green.
- Image library 5 (`9ce4cfcfaf5554964b2fd420821f13377dfb4303`): panel/controller connection, atomic reuse/removal, exact history, translations, coordination, and integrated library E2E. CI `51837786178` is green.
- Image library 6 (recette and documentation): cross-browser GIF/library proofs, responsive captures, memory and grid measurements, read-only smoke, coordinated derivative restore, and [the final acceptance report](recette/image-picker-library-acceptance.md). Its exact SHA and final CI run are recorded in PR #55.

## E2E race found during commit 1 CI

The first D run exposed the existing editor undo/redo race: a visible structural result could arrive before its asynchronous replay left `history.busy`, so the next keyboard action was ignored. The same targeted test was run against detached base `57ae116` and against D, confirming the base race rather than a graphic-format parsing failure.

D now serializes user Undo/Redo actions, waits for earlier actions before each replay, and includes the queue in Present, Back, and beforeunload guards. After the fix, both affected scenarios passed five consecutive local repetitions each (10/10). The initial failed CI run remains recorded in the PR; no check was disabled or removed.

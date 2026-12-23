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
- Text and image can be created with an empty image zone. Present and `sessions.create` refuse a missing required image or a graphic/`Slide.imageId` mismatch with a localized explanation. Title and Quote do not require an image.
- Legacy content has a voluntary conversion picker with real previews. Opening, previewing, backing out, and changing slides do not write. A confirmed conversion closes the current history group and makes one store change, preserving title, body, timer, notes, and any compatible image reference. Existing images are accepted only by Text and image; incompatible choices leave the original untouched.
- Conversion Undo and Redo each restore one complete business snapshot. The store tracks the confirmed graphic state and marks only graphic-to-legacy conversion Undo for the server guard. Data, timer, image identity, notes, and the slide version remain in their existing transactional channels.
- CI integration and Playwright servers opt into graphic writes with isolated absolute `/tmp` media directories. This is test-only activation; production and local defaults remain disabled.

## Direct editing and properties

- C's gesture overlay is mounted only in the deck editor. A fixed, clipped portal aligns it with A's real logical viewport; the height is derived at exactly 1600×900 to avoid aspect-ratio errors from nested CSS rounding. Pointer and keyboard previews stay in temporary rectangles and reach the store only once on commit. Projector and player never mount the overlay.
- Structured text editing preserves segment styles outside the edited range and supports accents, Chinese, emoji, newlines, and IME composition. No HTML is persisted. Font size, color, alignment, bold, italic, and logical rectangle fields use the same store commit path as gestures. Invalid numeric drafts remain visible but are not sent; the stage keeps the last valid rendering.
- History keys include object id and field, so typing in separate objects or properties does not merge. Selection changes close the group. Quote movement includes attribution, column inversion is one isolated command, and the existing global Undo/Redo queue remains the only replay path. Mobile properties open from the selected object and returning to Preview preserves that selection.
- The selected renderer reports overflowing object ids. Present additionally measures every current graphic in the validated document sequentially with fonts ready, using one offscreen container and a content/render-parameter cache rather than mounting hundreds of slides. The first overflow selects its slide and object and blocks launch with a localized explanation.

## Image import and association

- The image panel reuses B's multipart import route and normalized descriptor. File selection, retry, replacement, cancellation, slide/object changes, and unmount all invalidate earlier work through an abort controller and a generation/target guard. A response is applied only after re-reading the latest slide from the store, so it cannot overwrite newer alt/fit/focal edits or attach to another target. The previous image remains until a successful association; failures are localized and retry uses the same idempotency key.
- Normalized dimensions and MIME are cached by asset id without caching bytes or bypassing media GET authorization. Association updates structured `assetId` and `Slide.imageId` through one store mutation and one server transaction/version, with owner rights rechecked. Import promises join the existing global operation tracker, so Present, Back, and close wait for them before flushing or launching.
- Alt text and contain/cover are structured edits. Focal pointer movement is a temporary render-only preview with no save per pointer movement; pointer release, keyboard arrows, and reset are single commands. Cropping uses the existing normalized geometry and never re-encodes the source.
- The media lifecycle smoke now runs in CI alongside the graphic smoke. It covers atomic files, concurrent idempotency, EXIF normalization, formats and bounds, cross-account refusal, frozen session media, deck deletion, and historical reads.

## Delivery status

- Commit 1: compatible reading, derived legacy fields, media identity, write guards, authorized resolver, and renderer on editor/projector/player.
- Commit 2 (`187f0b0f259617744cbad9cc8b9b46279b01803b`): localized creation of all three presets, idempotent initial data, voluntary conversion with exact one-step Undo/Redo, and launch guards. Full CI run `51424281164` is green.
- Commit 3 (`f7cadb9f64ee79b61367f79990655bba7bedc1ac`): direct structured editing, C gestures in the editor only, object/field history, numeric properties, mobile selection, column inversion, and cached overflow launch guards. Full CI run `51431416742` is green.
- Commit 4: generation-safe image import/retry/replacement, atomic media association, alt/fit/focal editing, global operation tracking, and media lifecycle CI. Session activation and historical fallback remain for the next commit.
- Later commits: session activation and end-to-end delivery proofs.

## E2E race found during commit 1 CI

The first D run exposed the existing editor undo/redo race: a visible structural result could arrive before its asynchronous replay left `history.busy`, so the next keyboard action was ignored. The same targeted test was run against detached base `57ae116` and against D, confirming the base race rather than a graphic-format parsing failure.

D now serializes user Undo/Redo actions, waits for earlier actions before each replay, and includes the queue in Present, Back, and beforeunload guards. After the fix, both affected scenarios passed five consecutive local repetitions each (10/10). The initial failed CI run remains recorded in the PR; no check was disabled or removed.

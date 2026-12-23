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

A future numeric graphic version is preserved for reading and receives a localized unsupported-format message. Server transitions refuse to rewrite it, remove an existing graphic, or present it. Disabling `GRAPHIC_WRITES_ENABLED` preserves existing readers and legacy editing. Rollback must not strip `graphic` or restore a parser that silently removes unknown fields.

## Delivery status

- Commit 1: compatible reading, derived legacy fields, media identity, write guards, authorized resolver, and renderer on editor/projector/player. Graphic creation and editing remain disabled.
- Later commits: creation/conversion, direct editing, media association, session activation, and end-to-end delivery proofs.

## E2E race found during commit 1 CI

The first D run exposed the existing editor undo/redo race: a visible structural result could arrive before its asynchronous replay left `history.busy`, so the next keyboard action was ignored. The same targeted test was run against detached base `57ae116` and against D, confirming the base race rather than a graphic-format parsing failure.

D now serializes user Undo/Redo actions, waits for earlier actions before each replay, and includes the queue in Present, Back, and beforeunload guards. After the fix, both affected scenarios passed five consecutive local repetitions each (10/10). The initial failed CI run remains recorded in the PR; no check was disabled or removed.

# Media storage and retention

Status: schema and lifecycle foundation only. Import and reading endpoints remain disabled until their service, persistent volume, and integration are ready.

## Ownership and compatibility

Migration `20261223040000_media_ownership_and_session_retention` adds an independent `Media.ownerId`, an opaque `storageKey`, normalized dimensions, and a lifecycle state. Existing rows are backfilled from their deck owner and legacy path. `ownerDeckId` remains as optional provenance for compatibility with the currently deployed writer.

Deleting a deck now sets `Media.ownerDeckId` to null instead of cascading to the media row. Source `Slide` rows keep their existing behavior. A frozen `SessionSlide.mediaId` references the media with `ON DELETE RESTRICT`; `imageId` remains the public stable asset identifier and must match `mediaId` whenever both are present. The session capture trigger copies data, notes, titles through the existing session row, and the media reference in the same insert transaction as before.

New media content and ownership are immutable. Replacement requires a new media id. The legacy `path` column remains only so the previous application version can continue to run during a rolling deployment; new writers must use a server-generated opaque storage key outside the public directory.

## Orphan report and recovery

Historical `SessionSlide.imageId` values that have no matching media row are preserved with `mediaId = null`. They are not deleted or replaced with placeholder assets. Report them with:

```sql
SELECT ss."sessionId", ss.id AS "slideId", ss."imageId"
FROM "SessionSlide" ss
LEFT JOIN "Media" m ON m.id = ss."mediaId"
WHERE ss."imageId" IS NOT NULL AND m.id IS NULL
ORDER BY ss."sessionId", ss.position, ss.id;
```

The same report is available to server callers as `listOrphanedSessionMediaReferences`. Recovery requires a verified backup containing the exact original bytes and metadata. Restore the media with its original id in a transaction, verify its ownership and checksum, then set the matching `SessionSlide.mediaId`. If the bytes cannot be recovered, retain the historical reference and render an explicit unavailable-media fallback. Never erase the session or invent a substitute image.

## Rollback

A rolling application rollback is safe: the previous writer can still use `path` and `ownerDeckId`, while the new columns are nullable or have defaults. Do not roll back the database by restoring the deck cascade, because that can delete media still referenced by frozen sessions. Keep the additive schema and roll back only the application. A full database rollback requires restoring a coordinated backup into a separate environment, not reinstating the destructive foreign key in place.

## Verification

The migration is applied by the existing CI integration job on an empty PostgreSQL database. Fixture-based verification with a historical deck, ended session, note, image, and orphan report must run against an isolated PostgreSQL instance before activation. No production activation or manual VPS change is part of this change.

## Import pipeline

`POST /api/media` accepts authenticated multipart fields `deckId`, `operationKey`, and `file`. The server checks deck ownership, IP and per-user rate limits, the HTTP content length, and the decoded file size before image processing. The declared multipart MIME type is never trusted as proof of format.

Sharp 0.35.5 (Apache-2.0) is a direct, self-hosted dependency. JPEG, PNG, and WebP static images are decoded with a 24 MP input ceiling and at most two concurrent decodes by default. Animation, SVG, truncated data, and inconsistent output are rejected. EXIF orientation is applied before measuring the result. Metadata is stripped, alpha is preserved for PNG/WebP, and the long output side is limited to 2560 px without upscaling.

| Variable | Default | Purpose |
| --- | ---: | --- |
| `MEDIA_API_ENABLED` | `false` | Enables the route only when set to `true`; otherwise it returns 404. |
| `MEDIA_STORAGE_PERSISTENT` | `false` | Must be `true` after the operations team verifies a persistent volume. |
| `MEDIA_STORAGE_DIR` | unset | Absolute directory outside every public directory, for example `/var/lib/slide-solution/media`. |
| `MEDIA_MAX_INPUT_BYTES` | `10485760` | Maximum input size (10 MiB). |
| `MEDIA_MAX_INPUT_PIXELS` | `24000000` | Maximum decoded input pixels, including all frames. |
| `MEDIA_MAX_OUTPUT_LONG_SIDE` | `2560` | Maximum normalized long side. |
| `MEDIA_MAX_DECODE_CONCURRENCY` | `2` | Process-wide decode bound. |
| `MEDIA_MAX_OWNER_BYTES` | `1073741824` | Per-owner storage quota (1 GiB). |
| `MEDIA_IMPORTS_PER_MINUTE` | `30` | Per-user import budget; the IP budget is 60/min. |
| `MEDIA_IMPORT_WAIT_MS` | `30000` | Maximum wait for an identical in-flight retry. |
| `MEDIA_IMPORT_POLL_MS` | `50` | Retry polling interval. |
| `MEDIA_IMPORT_STALE_MS` | `300000` | Abandoned operation lease before controlled takeover. |

The route returns 503 when enabled without an attested persistent volume. Setting these variables is an activation decision for the integration work, not part of this branch. Ephemeral or public directories must not be used.

## Idempotency and files

Migration `20261223050000_media_import_operations` stores the operation key scoped by owner, deck id, SHA-256 payload hash, generated asset/storage ids, state, and error code. An identical retry returns the original descriptor without another decode or file. Different bytes or a different deck with the same owner/key returns `MEDIA_OPERATION_CONFLICT` (409). Identical concurrent retries wait for the existing claim; a stale claim can be replaced only with an optimistic version check. A failed operation can be retried with the same payload and receives a new identity.

Files are written mode `0600` under a mode `0750` root, synced, and published with an atomic hard link that refuses to overwrite an existing key. Temporary files are removed on failure. The database row and operation completion share one transaction, so a file never intentionally becomes available before its metadata commits. Interrupted writes remain visible to the file inventory for later reconciliation; automatic purging is deliberately not enabled.

Stable error codes include `MEDIA_INVALID_INPUT` (400), `MEDIA_UNSUPPORTED_FORMAT`, `MEDIA_ANIMATED`, and `MEDIA_DECODE_FAILED` (415), `MEDIA_TOO_LARGE` and `MEDIA_PIXELS_EXCEEDED` (413), `MEDIA_QUOTA_EXCEEDED` (507), `MEDIA_OPERATION_CONFLICT` and `MEDIA_IMPORT_IN_PROGRESS` (409), and `MEDIA_STORAGE_UNAVAILABLE` (503). Responses contain no storage path, internal error, or binary data. Successful responses have the common shape `{ "assetId", "width", "height", "mime" }`.

## Reading and authorization

`GET /api/media/{assetId}` uses the same activation locks as import. An authenticated owner reads with the session cookie alone. Historical host access requires `host=1&sessionId=...` and verifies both `GameSession.hostId` and the exact session, so two sessions sharing a PIN are never confused. Public projection requires `pin` and `slideId`, optionally accompanied by an exact `sessionId`; the SQL grant also requires a running session, phase `show`, `locked`, or `reveal`, and `currentSlideIndex = SessionSlide.position`. A media id alone grants no access, and no query selects notes or another slide's data.

`authorizeMediaRead` and `PrismaMediaAccessStore` accept a Prisma transaction client for D's transactional integration. Successful immutable bytes use `Cache-Control: private, max-age=3600, immutable` and `X-Content-Type-Options: nosniff`; errors use `no-store`. The response contains only the authorized MIME type and bytes, never the storage key or a filesystem path. Reads are rate-limited to 120 requests/minute/IP.

No physical deletion endpoint is provided. `MediaStorage.inventory()` and `listOrphanedSessionMediaReferences()` are read-only reconciliation inputs. Automatic purging remains disabled because frozen sessions, source slides, and Undo restorations can still reference prior bytes.

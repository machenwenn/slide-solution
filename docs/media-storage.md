# Media storage and retention

Status: schema, lifecycle, import, authorized reading, frozen-session integration, and V2 per-element media relations are implemented. Dedicated endpoints and Content/media writes are disabled by default; activation requires the explicit capabilities and an attested persistent volume documented in `content-graphic-integration.md`.

## Ownership and compatibility

Migration `20261223040000_media_ownership_and_session_retention` adds an independent `Media.ownerId`, an opaque `storageKey`, normalized dimensions, and a lifecycle state. Existing rows are backfilled from their deck owner and legacy path. `ownerDeckId` remains as optional provenance for compatibility with the currently deployed writer.

Deleting a deck now sets `Media.ownerDeckId` to null instead of cascading to the media row. Source `Slide` rows keep their existing behavior. A frozen `SessionSlide.mediaId` references the media with `ON DELETE RESTRICT`; `imageId` remains the public stable asset identifier and must match `mediaId` whenever both are present. The session capture trigger copies data, notes, titles through the existing session row, and the media reference in the same insert transaction as before.

Migration `20261226190000_graphic_v2_media_references` adds `SlideMediaReference(slideId, elementId, mediaId)` and `SessionSlideMediaReference(sessionId, slideId, elementId, mediaId)`. Their primary keys are respectively `(slideId, elementId)` and `(sessionId, slideId, elementId)`, with media indexes and `ON DELETE RESTRICT` media foreign keys. Slide and session-slide foreign keys cascade. The capture trigger copies source relations into the frozen session in the same transaction. V2 keeps `Slide.imageId` and frozen `SessionSlide.imageId`/`mediaId` null; classic content and V1 retain the singular path. The migration is additive and performs no JSON rewrite or backfill.

New media content and ownership are immutable. Replacement requires a new media id. The legacy `path` column remains only so the previous application version can continue to run during a rolling deployment; new writers must use a server-generated opaque storage key outside the public directory.

## Orphan report and recovery

Historical `SessionSlide.imageId` values that have no matching media row are preserved with `mediaId = null`. They are not deleted or replaced with placeholder assets. Report them with:

```sql
SELECT ss."sessionId", ss.id AS "slideId", ss."imageId", NULL::text AS "elementId"
FROM "SessionSlide" ss
LEFT JOIN "Media" m ON m.id = ss."mediaId"
WHERE ss."imageId" IS NOT NULL AND m.id IS NULL
UNION
SELECT r."sessionId", r."slideId", r."mediaId" AS "imageId", r."elementId"
FROM "SessionSlideMediaReference" r
LEFT JOIN "Media" m ON m.id = r."mediaId"
WHERE m.id IS NULL
ORDER BY "sessionId", "slideId", "elementId";
```

The same report is available to server callers as `listOrphanedSessionMediaReferences`. Recovery requires a verified backup containing the exact original bytes and metadata. Restore the media with its original id in a transaction and verify its ownership and checksum; then restore the matching singular `SessionSlide.mediaId` or per-element frozen relation from the same coordinated backup. If the bytes cannot be recovered, retain the historical reference and render an explicit unavailable-media fallback. Never erase the session, invent a substitute image, or remap one session's reference through another session with the same slide id.

For legacy metadata completeness, `listMediaMetadataInventory` and `pnpm exec tsx scripts/inspect-media-inventory.mjs` report state, dimensions, MIME, size, storage-key presence, and source/session reference counts. This inventory is read-only, reads no image bytes, and never prints storage keys. Incomplete legacy rows remain unchanged and are refused at launch with `MEDIA_LAUNCH_UNAVAILABLE`; no dimensions are invented and no mass migration or mass file read is performed.

`inspectGraphicMediaConcordance` and `pnpm exec tsx scripts/inspect-graphic-media.mjs` count invalid documents, missing/excess source and frozen relations, orphaned media references, and ownership mismatches. Session comparisons use compound `(sessionId, slideId)` identity. The report returns counts only, never private JSON, notes, text, storage keys, or file bytes.

## Rollback

A rolling application rollback is safe for classic content and V1: the previous writer can still use `path` and `ownerDeckId`, while the new columns, including `reservedBytes`, are nullable or have defaults. Do not roll back the database by restoring the deck cascade, because that can delete media still referenced by frozen sessions. Keep the additive schema, V2 relations, capture trigger, compatible readers, and frozen media, and roll back only the application. Disable Content and media writes with the departing artifact and apply the target artifact's documented read-only environment so old instances cannot overwrite V2; valid existing V2 reading and launch remain independent of write capabilities. A full database rollback requires restoring a coordinated backup into a separate environment, not reinstating the destructive foreign key in place.

## Verification

The migration is applied by the existing CI integration job on an empty PostgreSQL database. [Testing and evidence](testing.md) records the disposable-database reproduction procedure, including the historical fixture with a deck, ended session, note, image, and orphan report. The operations owner must repeat the relevant checks against the intended isolated environment before activation. No production activation or manual VPS change is performed by this repository change.

## Import pipeline

`POST /api/media` accepts authenticated multipart fields `deckId`, `operationKey`, and `file`. The server checks deck ownership, IP and per-user rate limits, then parses a bounded stream instead of calling `request.formData()`. File, field, part and header counts are bounded, actual received bytes are counted even without `Content-Length`, and abandoned or oversized streams are cancelled. The declared multipart MIME type is never trusted as proof of format.

Sharp 0.35.5 (Apache-2.0) is a direct, self-hosted dependency. JPEG, PNG, static WebP, and static or animated GIF are decoded with a 24 MP cumulative input ceiling and at most two concurrent decodes by default. GIF normalization preserves distinct frames, per-frame delays, loop metadata, transparency, and frame-based dimensions; it never silently reduces an animation to its first frame. SVG, APNG, animated WebP, truncated data, and inconsistent output are rejected. EXIF orientation is applied before measuring static results. Metadata is stripped, alpha is preserved, and the long output side of every frame is limited to 2560 px without upscaling.

| Variable | Default | Purpose |
| --- | ---: | --- |
| `MEDIA_API_ENABLED` | `false` | Enables the route only when set to `true`; otherwise it returns 404. |
| `CONTENT_WRITES_ENABLED` | `false` | Enables canonical V2 Content text, layout, and empty-zone writes without media while every reference is null. Media imports, ready-V1 first normalization, historical V1 restoration, and documents with non-null media references also require every media prerequisite below. Active classic and V1 authoring is retired. |
| `MEDIA_STORAGE_PERSISTENT` | `false` | Must be `true` after the operations team verifies a persistent volume. |
| `MEDIA_STORAGE_DIR` | unset | Absolute directory outside every public directory, for example `/var/lib/slide-solution/media`. |
| `MEDIA_MAX_INPUT_BYTES` | `10485760` | Maximum input size (10 MiB). |
| `MEDIA_MAX_INPUT_PIXELS` | `24000000` | Maximum decoded input pixels, cumulated across every animation frame. |
| `MEDIA_MAX_ANIMATION_FRAMES` | `200` | Maximum decoded GIF frames per import. |
| `MEDIA_MAX_OUTPUT_LONG_SIDE` | `2560` | Maximum normalized long side. |
| `MEDIA_MAX_DECODE_CONCURRENCY` | `2` | Process-wide decode bound. |
| `MEDIA_MAX_OWNER_BYTES` | `1073741824` | Per-owner storage quota (1 GiB). |
| `MEDIA_IMPORTS_PER_MINUTE` | `30` | Per-user import budget; the IP budget is 60/min. |
| `MEDIA_IMPORT_WAIT_MS` | `30000` | Maximum wait for an identical in-flight retry. |
| `MEDIA_IMPORT_POLL_MS` | `50` | Retry polling interval. |
| `MEDIA_IMPORT_STALE_MS` | `300000` | Abandoned operation lease before controlled takeover. |

`decks.get` reports `contentWritesEnabled` and `mediaWritesEnabled` separately. The media capability includes the Content capability, the enabled API, persistent storage, and an absolute storage directory. Canonical text, layouts, and empty image zones remain writable without it when all media references are null. Retired write variables are not aliases; configure `CONTENT_WRITES_ENABLED` before deploying the artifact or the service remains read-only.

Without configuration, both `POST /api/media` and `GET /api/media/{assetId}` return 404 with `MEDIA_API_DISABLED`. Setting `MEDIA_API_ENABLED=true` without both persistent-storage flags returns 503 with `MEDIA_STORAGE_UNAVAILABLE`; enabling the API alone never makes files available. Setting these variables is an operations-owned activation decision, not enabled by this repository change. Ephemeral or public directories must not be used.

The import route rejects a declared `Content-Length` above `MEDIA_MAX_INPUT_BYTES + 1 MiB` before parsing, and independently counts streamed body bytes up to the same bound. The file itself is capped at `MEDIA_MAX_INPUT_BYTES`; the additional 1 MiB is bounded multipart overhead, not extra image capacity. Busboy is configured with bounds of three fields, two files, four parts, and 20 header pairs per part; the route accepts only `deckId`, `operationKey`, and one `file`, rejecting duplicates or extras. An independent streaming guard caps each part at 20 headers and 64 KiB of header bytes. The route counts file bytes itself so the exact file limit is accepted and one additional byte is rejected. The exact nginx `/api/media` location enforces `client_max_body_size 11m` by default, including chunked requests, and configures request timeouts. Import rate limits are 60 requests/minute/IP and `MEDIA_IMPORTS_PER_MINUTE` per authenticated user. Excess requests return 429 with `MEDIA_RATE_LIMITED`.

## Collection methods

`GET /api/media` does not list media. When the module is fully enabled it returns 405 with `{ "error": { "code": "METHOD_NOT_ALLOWED", "message": "Use POST /api/media to import an image" } }`, `Allow: POST, OPTIONS`, and `Cache-Control: no-store`. `HEAD /api/media` returns the same status and headers without a body. `OPTIONS /api/media` returns 204 with the same Allow header. Disabled and storage-unconfigured behavior remains the existing 404 `MEDIA_API_DISABLED` and 503 `MEDIA_STORAGE_UNAVAILABLE` respectively. No public listing, redirect, physical deletion route, or media-management page is provided. Application callers use POST only for import and `/api/media/{assetId}` only for authorized reads; the nginx `location /` proxy has no collection-specific interception.

## Idempotency and files

Migration `20261223050000_media_import_operations` stores the operation key scoped by owner, deck id, SHA-256 payload hash, generated asset/storage ids, state, and error code. An identical retry returns the original descriptor without another decode or file. Different bytes or a different deck with the same owner/key returns `MEDIA_OPERATION_CONFLICT` (409). Identical concurrent retries wait for the existing claim; a stale claim can be replaced only with an optimistic version check. A failed operation can be retried with the same payload and receives a new identity.

Migration `20261225230000_media_import_reservations` adds `reservedBytes` without changing existing columns. After normalization, the import locks the owner row in PostgreSQL, recalculates ready media bytes plus other active reservations, and reserves the normalized output size before writing. The owner lock is not held during decoding or disk I/O. Completion locks the owner again, excludes the current reservation, and converts it to a ready media row atomically; failure or stale reconciliation releases it with `reservedBytes = 0`. Quota usage therefore includes concurrent imports and counts the same normalized bytes stored in `Media.size`; derivatives remain recreatable and consume no additional quota.

Files are written mode `0600` under a mode `0750` root, synced, and published with an atomic hard link that refuses to overwrite an existing key. Temporary files are removed on failure. The database row and operation completion share one transaction, so a file never intentionally becomes available before its metadata commits. Interrupted writes remain visible to the file inventory for later reconciliation; stale reservations are marked failed before usage is recalculated, while automatic file purging is deliberately not enabled.

Stable error codes include `MEDIA_INVALID_INPUT` (400), `MEDIA_UNSUPPORTED_FORMAT`, `MEDIA_ANIMATED`, and `MEDIA_DECODE_FAILED` (415), `MEDIA_TOO_LARGE`, `MEDIA_PIXELS_EXCEEDED`, and `MEDIA_ANIMATION_FRAMES_EXCEEDED` (413), `MEDIA_QUOTA_EXCEEDED` (507), `MEDIA_OPERATION_CONFLICT` and `MEDIA_IMPORT_IN_PROGRESS` (409), and `MEDIA_STORAGE_UNAVAILABLE` (503). Responses contain no storage path, internal error, or binary data. Successful responses have the common shape `{ "assetId", "width", "height", "mime" }`.

## Reading and authorization

`GET /api/media/{assetId}` uses the same activation locks as import. An authenticated owner reads with the session cookie alone. Historical host access requires `host=1&sessionId=...` and verifies both `GameSession.hostId` and the exact session, so two sessions sharing a PIN are never confused. Public projection requires `pin` and `slideId`, optionally accompanied by an exact `sessionId` that must match the resolved session; the SQL grant also requires a running session, phase `show`, `locked`, or `reveal`, and `currentSlideIndex = SessionSlide.position`. A media id alone grants no access, and no query selects notes or another slide's data.

`authorizeMediaRead` and `PrismaMediaAccessStore` accept a Prisma transaction client for the frozen-session integration. Frozen authorization uses a `UNION` of the legacy singular reference and V2 per-element relations, always scoped by the exact compound session/slide identity and current phase. Thumbnail and static GIF derivatives authorize against that same source grant. A second session using the same slide id cannot inherit media from another snapshot, and historical host reads survive source deck deletion.

Session launch deduplicates singular and per-element media IDs and uses one owner-scoped `FOR KEY SHARE` query inside the existing deck/slide-lock transaction; an empty ID list performs no Media query. Single and grouped reads share pure ownership and descriptor validation. Before insertion, expected JSON references must equal source relations. After capture, copied JSON and frozen relations must equal both expected and source references, while legacy rows retain `imageId = mediaId` and V2 singular aliases remain null. Incomplete copies fail with `MEDIA_SNAPSHOT_INCOMPLETE`; unavailable launch media fails with `MEDIA_LAUNCH_UNAVAILABLE`. Successful immutable bytes use `Cache-Control: private, max-age=3600, immutable` and `X-Content-Type-Options: nosniff`; errors use `no-store`. The response contains only the authorized MIME type and bytes, never the storage key or a filesystem path.

### Read rate limits

Media read rate limits are differentiated by authorization context and applied after the authorization lookup, so a venue where 100+ participants share one NAT IP is not throttled by a flat per-IP ceiling:

| Budget | Key | Limit | Purpose |
| --- | --- | ---: | --- |
| `mediaReadIpBackstop` | client IP | 1,200/min | Coarse ceiling bounding the authorization lookup cost itself; sized for the largest expected venue (200 participants × 4 images plus slide changes). |
| `mediaReadOwner` | user id | 600/min | Authenticated owner reads (editor, library). Independent of IP so a venue NAT does not throttle the host. |
| `mediaReadSession` | sessionId (or pin:slideId) | 2,000/min | Authorized public reads (projector, players). Keyed by session, not IP, so every participant behind the same NAT draws from the same room budget. Granted only after the session/slide/media relationship is validated. |
| `mediaReadRefused` | client IP | 30/min | Requests that fail authorization. Prevents the endpoint as a free authorization oracle. |

429 responses carry a `Retry-After` header. The per-IP backstop is intentionally high: it exists to bound database cost, not to throttle legitimate rooms. Import, join, and answer rate limits are unchanged.

### Personal library and static derivatives

`GET /api/media/library` is an authenticated, owner-scoped keyset pagination endpoint. It defaults to 24 items, caps the limit at 48, orders by `createdAt` descending then id descending, and returns only `assetId`, MIME, frame-based dimensions, and `createdAt`. It never accepts an owner id from the client and never returns bytes, titles, notes, `path`, or `storageKey`. Responses use `Cache-Control: private, no-store, max-age=0`; the existing collection `GET /api/media` contract is unchanged.

`GET /api/media/{assetId}?thumbnail=320` returns a static WebP thumbnail and `?static=1` returns a static WebP first frame. Authorization succeeds before derivative creation or cache access. Animated GIF originals keep their existing GET/HEAD MIME and bytes. Derivative requests are deduplicated while pending and cached in a recreatable LRU bounded to 128 entries and 32 MiB; cache entries and derivative reads create no Media row and consume no additional owner quota. The editor uses thumbnails in the personal grid and static frames for GIF only when reduced motion is requested. Original files and database rows remain the coordinated backup sources; derivatives can be recreated after restoration.

No physical deletion endpoint is provided. `MediaStorage.inventory()` and `listOrphanedSessionMediaReferences()` are read-only reconciliation inputs. Automatic purging remains disabled because frozen sessions, source slides, and Undo restorations can still reference prior bytes.

## Permissions and coordinated backup

The application requests mode `0750` when creating the storage root and `0600` for new files. The operations owner must also verify existing directories and files after provisioning or restoration; creation modes do not repair pre-existing permissions. The storage root must be outside every public directory and on the persistent volume attested by `MEDIA_STORAGE_PERSISTENT=true`.

The following is an operations runbook with placeholders, not a command executed by this repository change. Set `APP_USER`, `APP_GROUP`, and `MEDIA_STORAGE_DIR` to the deployment's actual values:

```bash
sudo install -d -m 0750 -o "$APP_USER" -g "$APP_GROUP" "$MEDIA_STORAGE_DIR"
sudo find "$MEDIA_STORAGE_DIR" -type d -exec chmod 0750 {} +
sudo find "$MEDIA_STORAGE_DIR" -type f -exec chmod 0600 {} +
stat -c '%a %U:%G %n' "$MEDIA_STORAGE_DIR" "$MEDIA_STORAGE_DIR"/*
```

Database rows and file bytes form one logical backup and must be captured while application writes are quiesced. Do not restore only one side: a database restore without its exact files creates unavailable media, while files without their rows are unreferenced and cannot be authorized. Use the same backup identifier for both artifacts and record a checksum manifest.

```bash
sudo systemctl stop "$APP_SERVICE"
pg_dump --format=custom --dbname="$DATABASE_URL" --file="/var/backups/slide-solution/$BACKUP_ID.db.dump"
sudo tar --create --preserve-permissions --numeric-owner \
  --file="/var/backups/slide-solution/$BACKUP_ID.files.tar" \
  --directory="$(dirname "$MEDIA_STORAGE_DIR")" "$(basename "$MEDIA_STORAGE_DIR")"
sudo systemctl start "$APP_SERVICE"
```

Restore both artifacts from the same `BACKUP_ID` into an isolated or intentionally replaced environment, then verify ownership, modes, migration status, descriptors, and file checksums before starting writes. The restore is a coordinated maintenance operation, not an in-place rollback of the additive migrations:

```bash
sudo systemctl stop "$APP_SERVICE"
pg_restore --clean --if-exists --dbname="$DATABASE_URL" "/var/backups/slide-solution/$BACKUP_ID.db.dump"
sudo tar --extract --preserve-permissions --numeric-owner \
  --file="/var/backups/slide-solution/$BACKUP_ID.files.tar" \
  --directory="$(dirname "$MEDIA_STORAGE_DIR")"
sudo chown -R "$APP_USER:$APP_GROUP" "$MEDIA_STORAGE_DIR"
sudo find "$MEDIA_STORAGE_DIR" -type d -exec chmod 0750 {} +
sudo find "$MEDIA_STORAGE_DIR" -type f -exec chmod 0600 {} +
pnpm exec prisma migrate status
sudo systemctl start "$APP_SERVICE"
```

Never reinstate the old deck cascade during recovery. Historical references that cannot be matched to restored bytes remain visible in the orphan report and require an explicit unavailable-media fallback.

## Control commands

Run controls against the intended isolated environment and explicit `DATABASE_URL`:

```bash
pnpm exec prisma migrate status
pnpm exec prisma migrate diff --from-url "$DATABASE_URL" --to-schema-datamodel prisma/schema.prisma --exit-code
pnpm exec tsx scripts/smoke-media.mjs
pnpm exec tsx scripts/inspect-media-inventory.mjs
node --import tsx scripts/smoke-graphic-v2-media.mjs
node --import tsx scripts/inspect-graphic-media.mjs
pnpm exec tsx scripts/inspect-content-migration.mjs
find "$MEDIA_STORAGE_DIR" -maxdepth 1 -type f -printf '%f %s bytes\n' | sort
```

Each smoke command requires a migrated test database, creates its own temporary storage directory, and removes its test rows and files. Neither enables the HTTP routes. Use the orphan SQL and concordance reports for read-only reconciliation; no automatic purge or physical deletion command is provided.

The Content migration smokes are deliberately separate from these routine controls. Apply and concurrency require `CONTENT_MIGRATION_DISPOSABLE=true` and an exact `CONTENT_MIGRATION_DATABASE_CONFIRMATION`, use synthetic metadata without reading media bytes, and remove their rows afterward. The coordinated restore smoke additionally requires `CONTENT_MIGRATION_RESTORE_DISPOSABLE=true`, distinct confirmed source/target databases and absolute storage parents, and reads only generated synthetic bytes. It proves a custom-dump plus file-archive restore between two disposable environments, including schema, semantic rows, quotas, frozen relations, and byte identity. Any real apply or rollback remains a separately approved coordinated operation using the same backup ID for PostgreSQL and the exact media files; the synthetic CI restore is not evidence for that production backup or restore.

See [Testing and evidence](testing.md) for empty-database, historical-fixture, migration-drift, persistent-read, and V2 frozen-relation reproduction steps. [Acceptance coverage](acceptance.md) indexes the executed image-library, coordinated-restore, cardinal, history, session-isolation, and browser evidence with its limits. [Performance references](performance.md) keeps the compact library and normalization measurements; new raw outputs belong in CI artifacts.

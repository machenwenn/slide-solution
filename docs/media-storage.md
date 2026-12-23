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

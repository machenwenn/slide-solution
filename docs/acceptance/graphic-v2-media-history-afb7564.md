# Graphic V2 frozen media and history acceptance

## Identification

| Item | Value |
| --- | --- |
| Integrated `dev` base | `8c4c63511334321eeeceb610f2aa690d21418a06` |
| Candidate production code | `afb7564836b11b3e80b4d21ce46104dfe290b326` |
| Exact bundle comparison base | `470317ea2aff64ed132102353248554b0253eba4` |
| Environment | Node `v22.24.0`, pnpm `12.23.0`, Next.js `15.5.29`, Playwright `1.66.0`, native PostgreSQL on loopback |
| Scope | Additive V2 per-element relations, shared write/history paths, frozen session authorization, verification, and documentation |

This is local candidate evidence. It is not a GitHub Actions, production, VPS, physical-device, or Safari/WebKit claim.

## Delivered behavior

- `SlideMediaReference` stores `(slideId, elementId, mediaId)` with primary key `(slideId, elementId)`. `SessionSlideMediaReference` stores `(sessionId, slideId, elementId, mediaId)` with primary key `(sessionId, slideId, elementId)`. Media foreign keys restrict physical deletion; slide and session-slide foreign keys cascade; media IDs are indexed.
- Migration `20261226190000_graphic_v2_media_references` is additive, performs no JSON rewrite/backfill, locks the existing tables while replacing the capture trigger, and copies source relations into frozen session rows in the same insert transaction.
- V2 keeps `Slide.imageId` and frozen `SessionSlide.imageId`/`mediaId` null. Classic content and V1 retain the existing singular path.
- Add, update, single restore, group restore, Undo, and Redo share the existing transactional write path. V1→V2 conversion preserves IDs, notes, and associations; Undo restores exact V1 content and alias, while Redo restores identical V2 content and relations. Selection, focus, grid navigation, and tool changes do not convert anything.
- Media lookups are deduplicated by asset ID and grouped. Source and frozen launch reads compare expected JSON, source relations, copied JSON, and frozen relations. Incomplete copies fail with `MEDIA_SNAPSHOT_INCOMPLETE`; unavailable media fails with `MEDIA_LAUNCH_UNAVAILABLE`.
- Frozen authorization combines legacy singular and V2 relation paths with exact session, slide, phase, and host scope. Historical host reads survive deck deletion. A second session using the same slide ID cannot read media excluded from its own snapshot. Thumbnails and static GIF derivatives use the same source grant.
- `CONTENT_GRAPHIC_V2_WRITES_ENABLED` defaults to false and is subordinate to the graphic/media prerequisites. It controls V2 writes, not compatible reading or launch of existing concordant V2 relations.
- Concordance reporting counts missing, excess, orphaned, and ownership-mismatched references using compound session/slide identity without returning private JSON, notes, text, storage keys, or bytes.

## Executed verification

On the exact candidate code:

- `pnpm test`: **37 script, 325 shared, and 455 web tests passed**. See [test-afb7564.txt](graphic-v2-media-history-afb7564/test-afb7564.txt).
- `pnpm typecheck`, `pnpm lint`, `pnpm i18n:check`, `pnpm audit:external`, Prisma validate/format, and semantic naming passed. The external audit scanned 502 files and found zero external runtime references. See [static-checks-afb7564.txt](graphic-v2-media-history-afb7564/static-checks-afb7564.txt) and [naming-afb7564.txt](graphic-v2-media-history-afb7564/naming-afb7564.txt).
- `pnpm build` passed on exact candidate code. See [build-afb7564.txt](graphic-v2-media-history-afb7564/build-afb7564.txt).
- All **23 migrations** applied to an empty disposable PostgreSQL database. `prisma migrate diff --from-url ... --to-schema-datamodel ... --exit-code` reported `No difference detected`. See [migrate-afb7564.txt](graphic-v2-media-history-afb7564/migrate-afb7564.txt) and [drift-afb7564.txt](graphic-v2-media-history-afb7564/drift-afb7564.txt).
- The real PostgreSQL/filesystem smoke completed **37 checks** with `Graphic V2 media smoke passed`. See [smoke-afb7564.txt](graphic-v2-media-history-afb7564/smoke-afb7564.txt). Every post-smoke concordance count returned to zero; see [inspect-afb7564.txt](graphic-v2-media-history-afb7564/inspect-afb7564.txt).
- Two targeted Playwright specs passed in fresh Chromium contexts against the exact-code production server: **2/2 in 11.3 seconds**. See [e2e-chromium-afb7564.txt](graphic-v2-media-history-afb7564/e2e-chromium-afb7564.txt).
- Playwright list/shard verification found **178 test/project cases**, distributed **60/59/59**. This is a list-only union check, not full local browser execution; see [e2e-shards-afb7564.txt](graphic-v2-media-history-afb7564/e2e-shards-afb7564.txt).

## Cardinal, history, and authorization proof

The real smoke proved the required cardinal case: A/X, B/X, C/Y, and empty zone E produce three references over two distinct Media rows. Repeated X has independent zones but one medium; E produces no reference. After A→Z and B removal, session 1 remains X/X/Y while session 2 contains Z/Y.

Launch data queries stayed grouped at **8 versus 8**. Transaction-control events and only additional random PIN-collision retries are excluded from this comparison; every media and snapshot query is counted. The smoke also proved restoration rebuilds relations, lost-response replay preserves identity, third-party media rolls back the whole mutation, referenced media cannot be physically deleted, the second public session cannot read X through the same slide ID, and historical host reads survive deck deletion without crossing session or owner boundaries.

The browser scenario proved V1→V2 conversion, exact Undo/Redo IDs/content/notes/aliases, three ready projector zones and one empty zone, one HEAD metadata request per distinct asset, and frozen projector/host reads after deck deletion.

## Browser and visual evidence

The final capture is `test-results/content-graphic-acceptance/v2-media/projector-multi.png` at 1600×900. An initial portrait-fixture capture was rejected as unclear; the scenario was strengthened with landscape fixtures, explicit zones, and displayed-image dimension assertions before the final run.

Final visual inspection confirmed three large landscape photos in one row: left and middle show the same registration image, right shows a different login image, and the separate empty zone has no image or error placeholder. No error page or editing control is visible. See [visual-review.txt](graphic-v2-media-history-afb7564/visual-review.txt). The PNG remains in `test-results` and the CI `content-graphic-acceptance-<shard>` artifact rather than being copied into production documentation.

## Initial-route bundle comparison

Independent exact-base and candidate production builds used `scripts/player-bundle.mjs` with Node 22 and Next.js 15.5.29.

| Route | Base gzip | Candidate gzip | Delta |
| --- | ---: | ---: | ---: |
| `/play` | 300,232 B | 300,603 B | **+371 B / +0.12%** |
| `/s/[pin]` | 307,954 B | 308,325 B | +371 B / +0.12% |
| `/host/[pin]` | 304,334 B | 304,704 B | +370 B / +0.12% |
| `/presentations/[id]` | 311,675 B | 312,063 B | +388 B / +0.12% |

For `/play`, raw JavaScript increased by 1,716 B (`+0.17%`) and Brotli by 207 B (`+0.08%`). The shared launch/content validation accounts for the common increase; the editor route also carries the conversion capability and panel. No experimental warning threshold was crossed. Raw evidence: [base](graphic-v2-media-history-afb7564/player-bundle-base-470317e.json), [candidate](graphic-v2-media-history-afb7564/player-bundle-afb7564.json), and [comparison](graphic-v2-media-history-afb7564/player-bundle-comparison.md).

## Limits and rollback

- Full three-shard GitHub E2E, merged-report verification, load tests, and deployment remain for CI; no successful result is claimed here.
- No production/VPS flag, production document, public endpoint, physical-deletion route, or automatic purge was added or activated.
- Chromium touch is emulated where applicable; physical devices and Safari/WebKit remain untested.
- Roll back only the application and disable both graphic write flags. Keep the additive migration, relations, capture trigger, compatible readers, frozen rows, and media bytes so existing V2 and historical sessions remain readable. Old instances must not overwrite V2.

A condensed record is preserved in [verification-summary.txt](graphic-v2-media-history-afb7564/verification-summary.txt).

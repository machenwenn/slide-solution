# Media storage verification

> Historical acceptance evidence. Counts and results describe the recorded
> baseline; current totals are maintained in [CI reliability](ci.md).

## Environment and scope

Historical verification used the baseline `b75fb4bc42594f5ec970b31b4e2e070e13f7dc3b`, native PostgreSQL 17 on loopback, isolated test databases, and temporary storage directories. No Docker, production system, manual VPS change, public demo route, or external media service was used.

The smoke test calls the real import, storage, lifecycle, and authorization services with Prisma. It simulates the launch association through the existing session-capture trigger and calls the real services directly. HTTP routes remain disabled by default.

## Reproduce

Use an empty, disposable database and an explicit local connection string:

```bash
export DATABASE_URL='postgresql://USER@localhost/DATABASE?host=/var/run/postgresql'
pnpm exec prisma migrate deploy
pnpm exec prisma migrate status
pnpm exec prisma migrate diff --from-url "$DATABASE_URL" --to-schema-datamodel prisma/schema.prisma --exit-code
pnpm exec tsx scripts/smoke-media.mjs
```

The smoke script creates and removes its own temporary media directory and cleans up its database rows. It requires a migrated test database and must never be pointed at production.

## Executed results

### Empty database and schema drift — historical snapshot

At the recorded baseline, all 19 migrations applied successfully to an empty PostgreSQL database.
- `pnpm exec prisma migrate status` reported `Database schema is up to date!`
- `pnpm exec prisma migrate diff --from-url "$DATABASE_URL" --to-schema-datamodel prisma/schema.prisma --exit-code` reported `No difference detected.`
- `pnpm exec prisma format --check` and `pnpm exec prisma validate` passed.

### Historical migration fixture

An old-schema fixture was created before migration `20261223040000` with a deck, an ended session, frozen title/body/speaker note, an image reference, and an orphaned historical image reference. Migrations `20261223040000_media_ownership_and_session_retention` and `20261223050000_media_import_operations` were then applied.

The fixture verified owner backfill, title/note preservation, orphan preservation and reporting, media retention after deck deletion with provenance cleared, and the protected frozen-session media reference. Its final output was:

```text
ok - historical fixture, orphan preservation, deck deletion, and protected media reference
```

The temporary fixture database was dropped afterward. No historical row was erased or replaced with a placeholder.

### Real PostgreSQL and filesystem smoke test

Command:

```bash
pnpm exec tsx scripts/smoke-media.mjs
```

The executed script ended with `Media smoke passed` after these 23 checks:

1. Unavailable disk returns `MEDIA_STORAGE_UNAVAILABLE`.
2. Concurrent identical imports return one asset id.
3. Concurrent identical imports create one media row.
4. Concurrent identical imports create one final file.
5. Success descriptors expose only `assetId`, `width`, `height`, and `mime`.
6. EXIF orientation is applied before JPEG descriptor dimensions are measured.
7. Static WebP is accepted.
8. SVG is rejected from decoded content rather than its declared MIME.
9. Truncated data is rejected.
10. The input byte bound is enforced.
11. The input pixel bound is enforced.
12. Reusing an operation key with different bytes returns `MEDIA_OPERATION_CONFLICT`.
13. Another account cannot import into the deck.
14. Launch binds the frozen slide to the media.
15. Launch preserves the private speaker note.
16. Deck deletion retains the owner and clears provenance.
17. Deck deletion leaves frozen content and notes unchanged.
18. A new Prisma client reads identical historical bytes after deck deletion.
19. Another account cannot read private media.
20. The current authorized public slide can read without the source deck.
21. Another host cannot read the historical session.
22. An ended session is not publicly readable.
23. The orphan report has no false positive.

Animated WebP rejection, output resizing without enlargement, PNG alpha preservation, decode-concurrency bounds, atomic no-overwrite writes, traversal rejection, retry cleanup, quota checks, exact-session authorization, and phase/slide authorization are covered by the dedicated Vitest suites. The real smoke test complements those tests; it does not claim to replace them.

### Final local validation — historical snapshot

At the recorded baseline:

- `pnpm typecheck` — passed.
- `pnpm lint` — passed, including `scripts/smoke-media.mjs`.
- `pnpm test` — 265 shared tests and 183 web tests passed, 448 total.
- `pnpm build` — passed; both dedicated media routes compiled as dynamic Node.js routes.
- Targeted image-pipeline suite — 5 tests passed.

CI results for each pushed SHA are recorded in PR #52. The private/session-media authorization revision `7c15cf00478c5b3a33e99a57fba45455b14f7eeb` initially failed only the existing editor Undo/Redo E2E scenario. A rerun of run `51387010331` completed successfully: `changes`, `check`, `integration`, `e2e`, and `load-test` all passed, with `deploy` skipped as configured. The following media revision was pushed only after that green result; its own final CI result is recorded in PR #52. These are historical results; current totals and status are maintained in [CI reliability](ci.md).

## Implemented integration evidence

Application wiring, transactional authorization, the two-tab picker, personal
library, animated GIF, static derivatives, and cross-surface browser checks are
implemented and recorded in [the image-picker acceptance report](acceptance/image-picker-library-acceptance.md).
The historical service-smoke results above remain useful lower-level evidence,
not a description of current totals or the current UI.

## Graphic V2 frozen relations — local candidate evidence

Candidate production code `afb7564836b11b3e80b4d21ce46104dfe290b326` was verified on native PostgreSQL with disposable databases and temporary storage. All 23 migrations applied to an empty database, the schema diff reported `No difference detected`, and the real V2 smoke completed 37 checks with `Graphic V2 media smoke passed`. The post-smoke concordance report returned zero for every count. Raw logs are preserved beside [the V2 frozen-media acceptance report](acceptance/graphic-v2-media-history-afb7564.md).

The same candidate passed `pnpm typecheck`, `pnpm lint`, `pnpm i18n:check`, `pnpm audit:external`, `pnpm build`, and `pnpm test` with 37 script, 325 shared, and 455 web tests. Two targeted Chromium specs passed against the exact-code production build. They covered V1→V2 conversion, exact Undo/Redo identities and aliases, three references over two distinct media, one empty zone, grouped metadata reads, projector rendering, and frozen reads after deck deletion. The final capture was visually inspected at `test-results/content-graphic-acceptance/v2-media/projector-multi.png`; it shows three large photo zones, with the left and middle sharing one image and the right using the other.

The exact-base bundle comparison against `470317ea2aff64ed132102353248554b0253eba4` measured `/play` gzip at 300,232 → 300,603 bytes (+371 B, +0.12%), below the experimental warning threshold. These are local candidate results, not a GitHub Actions, production, physical-device, or operations-activation claim.

## Operations-owned activation checks still required

- The operations owner must attest a persistent volume, provision permissions,
  configure reverse-proxy request-body limits and timeouts, and test a
  coordinated backup/restore in the intended environment before setting
  `MEDIA_API_ENABLED=true`. The recorded restore executed only against
  disposable local PostgreSQL and filesystem targets.
- Automatic physical purge remains disabled. Orphan inventory and retention cost
  must be reviewed before any future deletion policy is added.
- Production activation and reverse-proxy certification remain outside the
  recorded local acceptance scope.

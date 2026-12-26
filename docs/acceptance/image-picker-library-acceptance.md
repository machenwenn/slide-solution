# Image picker and personal library — acceptance

> Historical acceptance evidence for the exact SHAs below, not current CI
> status or policy. Current totals are maintained in [CI reliability](../ci.md).

## Evidence base

- Initial development base: `57e76fb5c6e7bf7d81b6a66ebc3568436104cbc4`.
- Required synchronization: merge commit `921c36c0aae7cc2079b4b3ec2aaecd215dab13b7`, integrating `dev` at `8a76b1f116984fc4cd6c834dbca2125ff60ad550` (PR #54, merged head `89659e79fb621ef3cace63d7282af4e9f84022cd`). Its exact-SHA CI run `51829781092` was green. The synchronized branch preserved free geometry, gestures, transparency, focal behavior, launch guards, descriptor caching, and collection-method contracts.
- Functional commits and exact-SHA CI:

| Commit | SHA | CI |
| --- | --- | --- |
| Private paginated library API | `0cf6bcf2cdcf3c9de901db2489de8c072124c47b` | `51822114797` |
| Isolated accessible dialog | `6899a513bc49603e9a082e9c570ed36d85ee3c37` | `51823858368` |
| Personal-image grid | `09a16d7783b31397ef9a6b5d9ed86f4fa697b07f` | `51825321029` |
| Free-layout synchronization | `921c36c0aae7cc2079b4b3ec2aaecd215dab13b7` | `51829781092` |
| Animated GIF and static derivatives | `23090dc92d226d78b44ebd645c4887575ea32387` | `51832065709` |
| Panel, association, history, translations, and library E2E | `9ce4cfcfaf5554964b2fd420821f13377dfb4303` | `51837786178` |

- Acceptance and documentation evidence: the exact SHA, final CI run, and CI-artifact links are recorded in PR #55 after the required exact-SHA run.

## Executed environment

Local acceptance used production builds, PostgreSQL 17 on loopback, isolated `/tmp` media directories, Chromium and Firefox installed by Playwright, and loopback-only Node listeners. The restore smoke used separate source/target databases and storage roots with real `pg_dump`, `pg_restore`, and `tar` artifacts. No public listener, tunnel, external media provider, production configuration, or VPS change was used. Final CI ran the complete Chromium suite on the exact pushed SHA.

At the recorded acceptance SHA, final local checks passed: strict typecheck, i18n generation check, strict ESLint, external-call audit, 319 web tests, 299 shared tests, production build, 40/40 graphic Chromium scenarios, and the 18 focused Chromium/Firefox scenarios recorded across the final runs. The read-only and coordinated-restore smokes also passed.

## Requirement coverage

| Domain | Executed evidence |
| --- | --- |
| Dialog and entry points | Only Upload and My images exist. The main action always opens Upload; image edit requests use the same picker. The dialog is portaled to `document.body`, keeping it visible when the properties panel changes responsive visibility. Native modal inertness, explicit Tab/Shift+Tab wrapping, arrows/Home/End, Escape, close button, real backdrop click, and focus restoration pass in Chromium and Firefox. Ctrl+Z inside the dialog does not reach editor history. |
| Upload and concurrency | Real multipart import, localized failure/retry with the same operation key, cancellation and late-response invalidation, double-file phase guard, target deletion after cancellation, and Present/Back waiting for an accepted save pass. Multiple-file drop selects nothing. Folder, URL, and HTML payload rejection is covered by module tests. A real animated-GIF DataTransfer drop creates exactly one POST and one association. |
| Bounds and formats | A valid PNG padded to exactly 10,485,760 bytes is accepted by the real pipeline; one additional byte returns `MEDIA_TOO_LARGE`. JPEG EXIF orientation, static WebP, PNG alpha, static GIF, bad MIME/signature, truncation, cumulative GIF pixels, and frame-count limits have dedicated tests. SVG, APNG, and animated WebP remain rejected. |
| Animated GIF | The original synthetic fixture has three distinct red/green/blue frames, delays `[40, 80, 120]`, and loop `0`. Stored bytes retain three frames, per-frame height 32 rather than strip height 96, delays, loop, and distinct pixels. Editor and projector use the animated original. Three projection samples at separate instants differ in both browsers. Reduced motion switches to an authorized static WebP first frame and identical samples remain identical. |
| Personal library | A new account gets the localized empty state and returns to Upload with zero writes. Real PostgreSQL pagination covers 50 identical-`createdAt` rows in pages of 24/24/2, deterministic id tie-breaking, and a newer row inserted between pages without loss or duplicates. Module tests also cover 25 rows, cursor validation, partial pages, and retry behavior. |
| Reuse and history | Import in the source deck and selection in the target deck preserve the same asset id with zero upload, zero new Media row, and zero quota change. Selection remains available after the source deck is deleted and provenance becomes null. Choosing the current asset closes with identical slide data/version and no mutation. Removal, Undo, and Redo preserve exact identity and properties without deleting bytes. Replacement clears alt, centers focal, and preserves geometry and fit. |
| Privacy | Another account receives an empty private list, no foreign thumbnail bytes, and 403 on foreign association. An anonymous caller receives 401 for the list and 404 for a thumbnail. Owner scoping is derived only from the authenticated session. Existing public-session and historical-host authorization suites remain green. |
| Read only | `scripts/smoke-media-readonly.mjs` runs with `GRAPHIC_WRITES_ENABLED=false`: object selection and thumbnail browsing work, upload/alt/remove controls are disabled, no save or upload request occurs, the slide version/data remain identical, and the existing image remains launchable. |
| Free-layout regression | All 40 scenarios across the nine `content-graphic-*` files passed on the final local production build in Chromium, including creation, editing, viewport, media, library, GIF, transparency, session, and acceptance coverage. The 18 focused library/GIF/media scenarios also passed in Firefox across the recorded runs. The complete existing suite runs in final CI; no test was skipped or weakened. |

## Defects found and fixed during acceptance

- Chromium could move focus out of the document after the last dialog control. Explicit first/last Tab wrapping now supplements native `<dialog>` behavior, and the keyboard regression test passes in both browsers.
- At 844×390 the properties aside becomes hidden. The picker was originally mounted inside that aside, which also hid the open dialog and emptied its accessible name. It is now portaled to `document.body`; the German landscape capture and accessible-name assertion pass.
- The first pagination fixture reused fixed IDs across local runs. It now uses a unique prefix per run, so a CI retry is independent rather than failing on a uniqueness conflict.

## Visual proofs

The existing CI artifact `content-graphic-acceptance` receives:

- `image-picker-upload-desktop.png`
- `image-picker-library-desktop.png`
- `image-picker-upload-phone-360x800.png`
- `image-picker-library-phone-360x800.png`
- `image-picker-upload-de-844x390.png`

The captures were visually inspected for clipping, blank thumbnails, overflow, unreadable labels, and missing controls. Phone layout uses two columns and touch selection successfully changes the associated asset. English, French, German, and Chinese accessible names were exercised; German low-height landscape remains within the viewport. These are automated browser captures, not a human screen-reader audit.

## Grid request and byte measurements

Raw results are preserved in [Chromium](image-picker-library/library-first-page-chromium.json) and [Firefox](image-picker-library/library-first-page-firefox.json). Each sample opens the first 24-item page at 1280×720 and waits for every card thumbnail.

| Browser | List response | Grid ready | Thumbnail requests | Thumbnail bytes | Original bytes | Reads including list |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Chromium | 132.93 ms | 389.70 ms | 24 | 67,488 | 626,208 | 25 |
| Firefox | 164.97 ms | 432.71 ms | 24 | 67,488 | 626,208 | 25 |

The derivatives use about 89% fewer bytes than the corresponding originals in this fixture. One thumbnail is requested per card, with no original-full-size gallery download. The 25 reads fit the existing 120 reads/minute/IP budget; no limit was raised. Timings are local observations, not production SLAs.

## Repeated GIF memory measurement

`scripts/bench-media-gif-memory.mjs` normalized the same 640×320, three-frame GIF 96 times after one warm-up and called the exposed Node GC before each sample. Raw samples are in [media-gif-memory-96.json](image-picker-library/media-gif-memory-96.json).

| Iteration | RSS bytes | Heap used bytes | External bytes |
| ---: | ---: | ---: | ---: |
| 1 | 112,992,256 | 8,942,408 | 4,608,925 |
| 12 | 138,944,512 | 9,015,504 | 4,617,157 |
| 32 | 152,051,712 | 9,019,264 | 4,608,965 |
| 64 | 157,458,432 | 9,039,776 | 4,608,965 |
| 96 | 159,166,464 | 9,045,104 | 4,617,157 |

Peak RSS was 160,866,304 bytes and median normalization time was 35.26 ms. RSS growth slowed substantially after the initial native warm-up while heap, external memory, and array-buffer values stayed nearly flat. This is evidence about this local Sharp/libvips workload only; it is not a proof of constant memory on every platform or a production capacity guarantee.

## Coordinated backup and derivative recreation

`scripts/smoke-media-derivative-restore.mjs` created a normalized animated GIF and its Media row, generated thumbnail/static derivatives, then backed up PostgreSQL and the original files. It restored both into separate targets and used a new derivative service with an empty cache. The executed result was:

```text
ok - database ownership and provenance survive coordinated restore
ok - database quota bytes survive coordinated restore
ok - original normalized bytes survive coordinated restore
ok - thumbnail is recreated byte-for-byte in an empty cache
ok - static frame is recreated byte-for-byte in an empty cache
ok - derivative recreation adds no Media row
ok - derivative recreation does not change owner quota
Media derivative restore smoke passed
```

Derivatives are recreatable memory-cache entries, not independent source media. They do not replace the coordinated database-plus-original-files backup required by `docs/media-storage.md`.

## Reproduce

Use disposable migrated databases and absolute isolated storage roots. Set the same `DATABASE_URL`, `MEDIA_STORAGE_DIR`, `NEXT_PUBLIC_APP_URL`, and loopback `HOSTNAME`/`PORT` for build, server, and Playwright. The focused browser command is:

```bash
pnpm build
E2E_BASE_URL=http://127.0.0.1:3001 E2E_BROWSER=chromium E2E_NO_WEBSERVER=1 \
  pnpm e2e e2e/session/content-graphic-library.spec.ts \
  e2e/session/content-graphic-gif.spec.ts e2e/session/content-graphic-media.spec.ts
```

Run the same command with `E2E_BROWSER=firefox` for the cross-browser sample. Additional proofs:

```bash
BENCH_OUTPUT=/tmp/media-gif-memory.json BENCH_REPETITIONS=96 \
  node --expose-gc --import tsx scripts/bench-media-gif-memory.mjs

DATABASE_URL="$DATABASE_URL" MEDIA_STORAGE_DIR=/tmp/media-readonly \
  node --import tsx scripts/smoke-media-readonly.mjs

SOURCE_DATABASE_URL="$SOURCE_DATABASE_URL" RESTORE_DATABASE_URL="$RESTORE_DATABASE_URL" \
SOURCE_MEDIA_STORAGE_DIR=/tmp/derivative-source \
RESTORE_MEDIA_STORAGE_DIR=/tmp/derivative-restored \
  node --import tsx scripts/smoke-media-derivative-restore.mjs
```

The restore command requires `pg_dump`, `pg_restore`, and `tar`, an already migrated source database, and an empty target database. It never points both URLs or storage roots at the same target.

## Limits and untested scenarios

- No physical phone, Safari/WebKit run, or human screen-reader audit was performed. Touch is browser-emulated; accessibility evidence is automated keyboard, focus, role, and accessible-name verification.
- The exact 10 MiB boundary was executed at the real image-pipeline boundary with a valid padded PNG. Multipart/proxy overhead and nginx behavior were not retested on a VPS; existing route tests cover the separate HTTP envelope guard.
- Memory and timing numbers are local synthetic-workload observations, not production budgets. No load limit was changed to make a test pass.
- Production activation, reverse-proxy configuration, physical-device certification, and operations-owned backup restoration remain outside the recorded local acceptance scope and require operations-owned validation before production activation. Automatic purge and physical deletion remain disabled.

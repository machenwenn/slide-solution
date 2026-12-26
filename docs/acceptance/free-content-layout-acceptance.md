# Free content layout — final acceptance

Date: 2026-12-25.

> Historical acceptance evidence for the exact SHAs below, not current CI
> status or policy. Current totals are maintained in [CI reliability](../ci.md).

## Scope and delivery evidence

- Scope: free content geometry, edge-to-edge projection, media access, and editor responsibility separation. External specification lot identifiers are not used as implementation names.
- Collection-method prerequisite: `70b628c13ce24f6d50668a17c2edad6af0296907`, [CI 51819919445](https://github.com/machenwenn/slide-solution/actions/runs/51819919445), green for `changes`, `check`, `integration`, `e2e`, and `load-test`; `deploy` skipped.
- Final acceptance SHA: `0c3a68bfe30bb8d0975237be7c32b32b5a69f22e`, [CI 51825195911](https://github.com/machenwenn/slide-solution/actions/runs/51825195911), green for `changes`, `check`, `integration`, `e2e`, and `load-test`; `deploy` skipped. The [CI artifacts](https://github.com/machenwenn/slide-solution/actions/runs/51825195911#artifacts) include `content-graphic-acceptance` (artifact `17864905268`), verified to contain all 13 PNG captures.
- Local proofs used Node 24.24.0, PostgreSQL, isolated absolute `/tmp` media storage, production builds for Chromium and Firefox, and loopback listeners only. No production/VPS configuration, public listener, or tunnel was used.

## Delivery history

| Semantic change | SHA | Recorded CI |
| --- | --- | --- |
| Empty graphics, natural overflow, and atomic image removal | `142b7e661ceb7376c73b1b0547586237621eacf0` | [51802633568](https://github.com/machenwenn/slide-solution/actions/runs/51802633568) |
| Content-duration removal with write-time normalization | `e164369baba956e8470e72aff5519d38b9b337de` | [51805871005](https://github.com/machenwenn/slide-solution/actions/runs/51805871005) |
| Edge-to-edge editor and projection | `5343c0069dfccec8795f96880c334702dcc7c804` | [51807972720](https://github.com/machenwenn/slide-solution/actions/runs/51807972720) |
| Free geometry, stable layers, and native object selection | `9f7cf306a8fe06168f0fc41f46fc88fc0a18b692` | [51810442468](https://github.com/machenwenn/slide-solution/actions/runs/51810442468) |
| Transparency and legacy cover-crop compatibility | `3fa8dca9e22d81a21df40d062edde4b7d64e878e` | [51813723413](https://github.com/machenwenn/slide-solution/actions/runs/51813723413) |
| Grouped launch reads and context-scoped descriptor cache | `4b1dd0fd1ff98dda63247a80b2e97d8daaf11fa9` | [51817896167](https://github.com/machenwenn/slide-solution/actions/runs/51817896167) |
| Coherent collection-method responses and activation checks | `70b628c13ce24f6d50668a17c2edad6af0296907` | [51819919445](https://github.com/machenwenn/slide-solution/actions/runs/51819919445) |
| Final real-input, browser, privacy, restart, and documentation acceptance | `0c3a68bfe30bb8d0975237be7c32b32b5a69f22e` | [51825195911](https://github.com/machenwenn/slide-solution/actions/runs/51825195911) |

All listed runs were green at their exact SHAs. Their historical test counts are
not current totals; see [CI reliability](../ci.md) for the current baseline.

## Requirement matrix

| Requirement | Observable evidence |
| --- | --- |
| Classic and graphic content have no duration, automatic advance, or question sound | The new acceptance scenario installs legacy five-second values directly in PostgreSQL, then verifies no duration input, no `phaseEndsAt`, unchanged `show` phase and slide index after each 5.5-second observation window, no media `play()` call after the lobby, and no source-row rewrite. Classic/editor and realtime regressions also pass. |
| Empty slides and long text present immediately | `content-graphic-create.spec.ts` presents every empty preset without media requests or gray placeholders. `content-graphic-edit.spec.ts` proves natural text overflow remains visible, has no overflow alert or launch guard, and presents while another slide is selected. The renderer keeps only the terminal 1600×900 plan mask. |
| Text stays above images on all four surfaces; covered images remain recoverable | `ContentGraphicRenderer.test.ts` now checks paint order independently on `editor`, `projector`, `player`, and `thumbnail`. Shared order/hit-order tests, native object selection, off-screen numeric editing, pointer movement, and screenshot-pixel alpha/overlap proofs pass. |
| Off-frame pointer, keyboard, and numeric geometry agree | The new real-input scenario reaches `x=-120`, `y=-60`, `width=400`, `height=300` by held Shift+arrow keys, computed pointer movement, and numeric fields; it checks Undo/Redo and reload. The visible rectangle is 280×240 logical units. Existing larger-than-plan, fully off-plan, and Recenter cases remain green. |
| Present immediately after a drop, including a slow save | A gated `decks.updateSlide` request proves that Present creates no session while the drop save is blocked. Releasing it produces exactly one session whose frozen graphic equals the latest deck data and expected off-plan rectangle. Existing delayed-import and double-present proofs also pass. |
| Reconnect and history survive replacement, deck deletion, and restart | Projector/player reconnect scenarios retain the original asset after replacement and deck deletion. `smoke-graphic-restart.mjs` passes 15 checks, including a real production-process replacement, identical bytes and dimensions, projector reload, player rejoin, and a new Prisma client. |
| Quiz behavior and privacy remain unchanged | The 101-check realtime smoke covers timers, locking, reveal, scores, leaderboard, rejoin, and room isolation. HTTP/WebSocket acceptance frames contain no speaker note, storage root/key, or pre-reveal `correctIndex`. Classic conflict and foreign-media scenarios remain refused without an API bypass. |
| Viewport and projection formats | Real rectangle and overlay proofs pass at 1920×1080, 1366×768, 1280×720, 1024×768, and 2560×1080, including letterbox origins, fullscreen entry/exit, and stable overlays. Emulated touch covers 390×844, 844×390, and 1024×768. |

## Browser and visual matrix

| Browser | Mode | Result and limits |
| --- | --- | --- |
| Chromium 160 | Production build | 33 graphic/collection scenarios and 27 classic scenarios pass. Touch is Chromium/CDP emulation, not a physical phone. Thirteen captures were generated and inspected through a temporary contact sheet; no blank rendering, gross clipping, distortion, opaque placeholder, or handle obstruction was visible. Fine sub-pixel typography is not judged from the contact sheet; geometry and alpha have separate numerical proofs. |
| Firefox 162 | Production build | Five focused scenarios pass: integrated desktop captures, legacy content timers/audio, off-plan input equivalence, slow-drop Present, and viewport/overlay/fullscreen behavior. Fullscreen uses a real click before the request. |
| WebKit 27.2 | Development server only | The same five focused scenarios pass in small groups. Production HTTP loopback correctly sets a `Secure` session cookie that WebKit refuses, so no production-mode WebKit claim is made. Sequential keyboard input and value assertions are used in shared auth/join helpers to avoid controlled-input loss. Safari and iOS remain untested. |

New captures are written to `test-results/content-graphic-acceptance` and uploaded as the CI artifact `content-graphic-acceptance`; no new PNG series is committed to production documentation directories. Historical before-captures remain unchanged in `docs/acceptance/content-graphic-acceptance`.

## Regression and scale evidence — historical snapshot

At this acceptance SHA:

- 552 Vitest tests: 299 shared and 253 web.
- 33 Chromium graphic/collection scenarios, 27 classic scenarios, five focused Firefox scenarios, and five focused WebKit scenarios.
- Media lifecycle: 23 checks. Graphic content: 43 checks. Concurrency: 68/68. Realtime: 101/101. Real restart: 15 checks.
- Strict typecheck, strict ESLint, i18n freshness, `git diff --check`, and production build pass locally; CI also runs the external-call audit.
- [media-scale-benchmark.md](../media-scale-benchmark.md) preserves the five-repetition 10/100/500-slide comparison. At 500 slides, transaction medians changed from 504.3→123.2 ms with repeated media and 404.2→124.1 ms with distinct media. The no-media 500-slide total variance is retained rather than claiming a universal improvement. Every benchmark deck produced one typing save and one pointer-movement save; selection, preview, resize, and focus proofs produce no save.

## Final responsibility split

| Owner | Responsibility |
| --- | --- |
| `apps/web/src/app/presentations/[id]/deck-editor.tsx` | Deck loading, provider composition, and workspace assembly; it no longer owns rendering, import, structure, history, or launch implementations. |
| `apps/web/src/components/editor/` | Views, modals, navigation, slide stage, notes, and the structure/operation/history/selection/launch controllers. |
| `apps/web/src/lib/deck-draft-store.ts` | The existing document, save coordination, command history, and idempotent mutation owner; no parallel graphic save path was introduced. |
| `apps/web/src/components/content-graphic/` | Structured rendering, media resolution/import, properties, free geometry, temporary gestures, and editor-only overlays. |
| Shared content/graphic modules | Validation, presets, text derivation, technical bounds, paint/hit order, and timer policy. |
| Server session/media services | Owner rights, transaction/version checks, grouped media validation, frozen snapshots, durable bytes, and historical authorization. |

## Remaining limits

- No physical phone, Safari/iOS, or assistive-technology validation was performed. WebKit evidence is development-mode only for the cookie reason above.
- Scale results are local comparative microbenchmarks, not production capacity guarantees or SLAs.
- Poll, word cloud, and open text retain their existing timers for separate product arbitration. The first graphic Pick Answer remains deferred.
- Automatic orphan-file purging remains disabled. Production graphic writes remain disabled by default, and no production activation was performed.

## Repeat browser selection

Current CI configuration and test totals are maintained in [CI reliability](../ci.md). For a focused local run against an already configured loopback server, set `E2E_BROWSER=firefox` or `E2E_BROWSER=webkit` and pass the desired spec files to `pnpm exec playwright test`. Use the production server for Chromium/Firefox. WebKit requires an HTTPS production origin or the development-server limitation documented above.

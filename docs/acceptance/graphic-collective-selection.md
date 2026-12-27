# Graphic collective selection acceptance

- **Base:** `98dfdacdebbbd6cefca0a45984f941fe9ad3acb3`
- **Runtime and test candidate:** `0b3d0333be659fb35d949e37073547e953e0c000`
- **Executed:** 2026-12-27, local Linux sandbox, Node 22.24.0, pnpm 12.23.0, Next.js 15.5.29, Chromium 160, PostgreSQL 16.4, Redis 7.2.5
- **Scope:** ordered editor-local selection, positive-area marquees, bounded collective movement, block duplication/deletion, exact selection replay, keyboard/mobile/IME guards

This is a dated local evidence snapshot. It is not a claim about current GitHub CI, production, physical devices, or load capacity. The documentation-only commit that contains this report does not change the runtime candidate; exact PR-head CI remains required.

## Delivery units

| Commit | Change |
| --- | --- |
| `a586014` | Shared collective duplication and deletion operations with capacity and identity checks |
| `c1080b9` | Ordered selection state, replay notifications, rotated geometry, marquee and collective gesture layer |
| `a1b07ed` | Stage commands, object actions, properties checklist, mobile mode and four locale catalogs |
| `0b3d033` | Six real-browser acceptance scenarios |

No schema migration, new dependency, document-field selection state, paint-order field, public listener, tunnel, or production flag change was introduced. Rollback is a revert of these commits while retaining the existing V1/V2 readers.

## Requirement evidence

| Requirement | Observed proof |
| --- | --- |
| Ordered local selection and primary member | Shift add/remove, last-added primary, group preservation on pointer-down, single-member selection on a no-drag click, covered/off-plan Ctrl+A, and no selection autosave or paint-order mutation |
| Keyboard and panel access | Tab, Enter and Space operate the object checklist; mixed-values copy and selected count remain visible; Delete outside graphic focus produces no write |
| Marquee geometry | Reverse and forward drags, stable Shift union across an empty frame, positive-area polygon tests, edge-contact rejection and rotated empty-bound-corner rejection |
| Collective movement | One write for an off-plan two-member drag, equal deltas and unchanged relative geometry/order, exact Undo/Redo, one write for held Shift+arrows, and no relative drift at the ±1,000,000 member limit |
| Gesture and editing Escape | Active-gesture Escape writes nothing; editing Escape returns focus to the object; the next Escape clears selection; Escape in the Add Slide dialog leaves graphic selection intact |
| Block commands and replay | One transaction per duplication/deletion, projected 32-object capacity refusal, duplication Undo empties selection, duplication Redo selects copies, deletion Undo restores and selects them |
| Autosave and slide identity | Selection changes while a gated autosave is in flight remain local and the saved rectangle is correct; 20 alternating slide changes with reused IDs clear selection and editing every time |
| Chinese IME and touch | CDP composition does not trigger Select All or duplicate text during focus loss; mobile checkboxes select three objects and a background CDP touch sweep creates no marquee and preserves selection |

## Verification executed

| Check | Result | Raw evidence |
| --- | --- | --- |
| Full unit and script suites | 37 script, 335 shared and 463 web tests passed | [unit.txt](graphic-collective-selection/unit.txt) |
| Static checks | TypeScript, ESLint, locale freshness and `git diff --check` passed | [typecheck.txt](graphic-collective-selection/typecheck.txt), [lint.txt](graphic-collective-selection/lint.txt), [i18n.txt](graphic-collective-selection/i18n.txt) |
| External-call audit | 521 files scanned, zero external runtime references | [external-audit.txt](graphic-collective-selection/external-audit.txt) |
| Semantic naming | Branch and all code/test commits passed | [semantic-naming.txt](graphic-collective-selection/semantic-naming.txt) |
| Production builds | Candidate and exact-base builds passed | [build.txt](graphic-collective-selection/build.txt), [base-build.txt](graphic-collective-selection/base-build.txt) |
| Collective Chromium acceptance | 6/6 passed in 23.9 seconds, one worker, production server | [e2e-collective.txt](graphic-collective-selection/e2e-collective.txt) |
| Existing graphic regressions | 10/10 edit and 6/6 free-object/reader/viewport scenarios passed on the production candidate | [e2e-edit.txt](graphic-collective-selection/e2e-edit.txt), [e2e-regressions.txt](graphic-collective-selection/e2e-regressions.txt) |
| Integration smokes | 43 graphic-content checks and 37 V2-media checks passed | [smoke-graphic-content.txt](graphic-collective-selection/smoke-graphic-content.txt), [smoke-graphic-v2-media.txt](graphic-collective-selection/smoke-graphic-v2-media.txt) |

An earlier long development-server regression run encountered a cgroup OOM kill. Its interrupted results are not counted as evidence. Every affected scenario was rerun successfully on the production builds recorded above.

Ordered, collective and mobile captures were generated under `test-results/content-graphic-collective-selection` and visually inspected: member outlines and the dashed collective envelope were visible, collective resize handles were absent, the panel was complete, and no obvious blank rendering or horizontal mobile clipping appeared. Fresh editor/projector captures from the free-object regression were also inspected; projection contained no editor overlay or broken placeholder. Captures remain outside Git according to repository policy.

## Exact-base player bundle

Both reports use Node 22.24.0, Next.js 15.5.29 and the same production-build environment. Initial JavaScript is the deduplicated `/layout` plus route manifest union; CSS and dynamic imports are excluded.

| `/play` measure | Base `98dfdac` | Candidate `0b3d033` | Delta |
| --- | ---: | ---: | ---: |
| Raw | 1,023,473 B | 1,027,452 B | +3,979 B (+0.39%) |
| Gzip | 302,155 B | 302,967 B | +812 B (+0.27%) |
| Brotli | 261,094 B | 261,834 B | +740 B (+0.28%) |

The increase is below both experimental warning thresholds and is not a release gate. Raw reports: [base](graphic-collective-selection/player-base.json), [candidate](graphic-collective-selection/player-candidate.json), and [comparison](graphic-collective-selection/player-comparison.json).

## Remaining verification and limits

- GitHub CI must run all three E2E shards, the merged report, integration jobs, and the approved 200-player plus 5×40-player load tests on the exact PR head. No local result above substitutes for those checks.
- Chromium touch is CDP emulation, not a physical-phone proof. Safari, WebKit, physical devices and assistive-technology validation were not performed.
- Layers/paint-order editing, oriented resize, alignment/distribution, and later specification increments remain deferred.

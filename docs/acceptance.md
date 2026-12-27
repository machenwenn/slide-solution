# Acceptance coverage

This matrix maps capabilities to reproducible checks and historical evidence. **SHA and result columns describe the recorded run only; they are not current CI status.** Current guarantees come from the latest successful PR or workflow run of the listed command. See [Testing and evidence](testing.md) for reproduction and [CI reliability](ci.md) for current gates.

## Capability matrix

| Capability | Invariant verified | Reproducible test or command | Last recorded SHA | Recorded result | Known limit | Evidence |
| --- | --- | --- | --- | --- | --- | --- |
| Document history and Undo/Redo | Lost responses preserve intent; structural replays are idempotent; grouped quiz/leaderboard history is atomic | `pnpm test`; `node scripts/smoke-concurrency.mjs`; `e2e/session/editor-draft.spec.ts` | `7ad6e90` | Historical local unit/API/browser checks and final recorded CI passed | Undo stacks restart empty after reload; idempotency records expire after 24 h | [Historical report][history-report] |
| Integrated content graphics | Structured editing, import, projection, privacy, and restart preserve media identity | Graphic Vitest/Playwright suites; `node --import tsx scripts/smoke-graphic-restart.mjs` | `38dfef76f48c47aac14c60dac2fb8ed162429943` | Recorded CI run passed; local restart and 22 focused graphic scenarios passed | Chromium-only evidence; physical phones and Safari were not covered | [CI 51454256008](https://github.com/machenwenn/slide-solution/actions/runs/51454256008) |
| Free geometry and projection | Off-plan input methods agree; content has no timer; projection preserves the complete plan | `e2e/session/content-graphic-edit.spec.ts`; `content-graphic-viewport.spec.ts`; `content-graphic-transparency.spec.ts` | `0c3a68bfe30bb8d0975237be7c32b32b5a69f22e` | Recorded CI passed; focused Chromium, Firefox, and development-mode WebKit scenarios passed | WebKit evidence was development-mode only; no physical-device or assistive-technology audit | [CI 51825195911](https://github.com/machenwenn/slide-solution/actions/runs/51825195911) |
| Image picker and personal library | Owner-scoped pagination, accessible dialog, animated GIF, reuse, and read-only behavior | `e2e/session/content-graphic-library.spec.ts`; `content-graphic-gif.spec.ts`; `node --import tsx scripts/smoke-media-readonly.mjs` | PR #55 historical candidate | Recorded local Chromium/Firefox and restore checks passed | No human screen-reader audit, physical device, or production proxy certification | [PR #55](https://github.com/machenwenn/slide-solution/pull/55) and [historical report][library-report] |
| Selection handles | Eight handles preserve off-center geometry, plan clipping, and one history commit | Gesture/stage Vitest suites; `e2e/session/content-graphic-edit.spec.ts`; `editor-responsive.spec.ts` | `604073c8d9dcc606649b2b6ff401f00a1dcffe4c` | Historical local run: 17/17 targeted Chromium scenarios | No physical mobile, Safari, or WebKit claim in that candidate report | [Historical report][handles-report] |
| Graphic V1/V2 contract | Exclusive readers reject malformed V2; conversion preserves IDs, content, orders, and media references | Shared contract/adapter tests; `pnpm --filter @slide-solution/shared test` | `8f2bc1bc0fbab80d51eb8059fb3dbaefbeb1ae54` | Historical local contract, adapter, guard, static, and build checks passed | Candidate report did not claim visual or physical-device acceptance | [Historical report][contract-report] |
| Rendering separation | Public Content reading excludes author modules; delayed editor chunks cannot render stale slides | `node --test scripts/content-rendering-boundaries.test.mjs`; `e2e/session/content-rendering-boundaries.spec.ts` | `85899cac3455c596da95c464a399d2ac3ae198ed` | Historical local run: AST guards and 33/33 targeted Chromium scenarios passed | Existing question editors still reach the draft store; this is not a complete registry split | [Historical report][rendering-report] |
| Multi-surface V2 reading | Reading order, paint order, rotation, and read-only behavior remain independent on four surfaces | Renderer/view tests; `e2e/session/content-graphic-v2-readers.spec.ts` | `470317ea2aff64ed132102353248554b0253eba4` | Historical local run: 24 targeted tests and 34/34 Chromium scenarios passed | Frozen multi-media launch was separate work in that candidate | [Historical report][surface-report] |
| Frozen V2 media and history | Source/frozen relations match; exact session authorization survives deck deletion | `node --import tsx scripts/smoke-graphic-v2-media.mjs`; `e2e/session/content-graphic-v2-media.spec.ts` | `afb7564836b11b3e80b4d21ce46104dfe290b326` | Historical local candidate: 37 smoke checks and 2/2 targeted Chromium scenarios passed | The candidate report explicitly did not claim full CI, production, or physical-device validation | [Historical report][media-history-report] |
| Free graphic objects | Insert/duplicate/replace/delete preserve exact history, relations, and late-import guards | `e2e/session/content-graphic-free-objects.spec.ts`; shared graphic operation tests | Merge `98dfdacdebbbd6cefca0a45984f941fe9ad3acb3` | [CI 52012344911](https://github.com/machenwenn/slide-solution/actions/runs/52012344911) passed on the recorded merge | Physical devices, Safari/WebKit, and production activation remain separate | [PR #77](https://github.com/machenwenn/slide-solution/pull/77) |
| Collective graphic selection | Ordered local selection, positive-area marquees, bounded movement, and block history remain editor-local | `e2e/session/content-graphic-collective-selection.spec.ts`; graphic regression suites | Candidate `0b3d0333be659fb35d949e37073547e953e0c000` | Historical local candidate: 6/6 collective and 16/16 selected regression scenarios passed | Exact PR-head CI was still required by the candidate report; no physical-device claim | [PR #78](https://github.com/machenwenn/slide-solution/pull/78) and [historical report][collective-report] |
| Media storage and authorization | Import bounds, idempotency, frozen reads, orphan reporting, and owner/session isolation | `pnpm exec tsx scripts/smoke-media.mjs`; media Vitest suites; CI integration job | Historical baseline `b75fb4bc42594f5ec970b31b4e2e070e13f7dc3b` | Historical local smoke: 23 checks passed; CI migration and integration gates are reproducible | Operations must certify the intended volume, proxy, and coordinated restore before activation | [Media storage](media-storage.md) and [testing guide](testing.md) |
| Visual regression references | Reviewed public-screen baselines are compared automatically at eight viewports | `pnpm exec playwright test e2e/visual/visual.spec.ts` | Current reference files are tracked; no new run is claimed by this matrix | Active comparison suite; update only through a reviewed visual PR | Rasterizer tolerances and environment differences remain documented in the spec | [`e2e/visual/visual.spec.ts`](../e2e/visual/visual.spec.ts) |

Unverified scope must remain explicit: physical phones, Safari/iOS, assistive-technology audits, production activation, and production capacity are not implied by these historical rows.

## Historical snapshots

The following immutable links preserve the former narratives at `82aa9f2520681d401ea1e3f7e8b9f559883e74ed`. They are historical references, not additional current sources of truth. Raw captures, logs, and JSON measurements from that tree remain recoverable through Git history; new raw outputs belong in CI artifacts as described in [Testing and evidence](testing.md).

- [Document V1 and Undo/Redo reliability][history-report]
- [Integrated content graphics][graphics-report]
- [Free content layout][layout-report]
- [Image picker and personal library][library-report]
- [Graphic selection handles][handles-report]
- [Graphic document contract][contract-report]
- [Content rendering boundaries][rendering-report]
- [Graphic V2 surface readers][surface-report]
- [Graphic V2 frozen media and history][media-history-report]
- [Graphic free objects][free-objects-report]
- [Graphic collective selection][collective-report]
- [Player bundle measurements][bundle-report]

[history-report]: https://github.com/machenwenn/slide-solution/blob/82aa9f2520681d401ea1e3f7e8b9f559883e74ed/docs/acceptance/document-v1-history-reliability.md
[graphics-report]: https://github.com/machenwenn/slide-solution/blob/82aa9f2520681d401ea1e3f7e8b9f559883e74ed/docs/acceptance/content-graphic-acceptance/VERIFICATION.md
[layout-report]: https://github.com/machenwenn/slide-solution/blob/82aa9f2520681d401ea1e3f7e8b9f559883e74ed/docs/acceptance/free-content-layout-acceptance.md
[library-report]: https://github.com/machenwenn/slide-solution/blob/82aa9f2520681d401ea1e3f7e8b9f559883e74ed/docs/acceptance/image-picker-library-acceptance.md
[handles-report]: https://github.com/machenwenn/slide-solution/blob/82aa9f2520681d401ea1e3f7e8b9f559883e74ed/docs/acceptance/graphic-selection-handles-604073c.md
[contract-report]: https://github.com/machenwenn/slide-solution/blob/82aa9f2520681d401ea1e3f7e8b9f559883e74ed/docs/acceptance/graphic-document-contract-8f2bc1b.md
[rendering-report]: https://github.com/machenwenn/slide-solution/blob/82aa9f2520681d401ea1e3f7e8b9f559883e74ed/docs/acceptance/content-rendering-boundaries-85899ca.md
[surface-report]: https://github.com/machenwenn/slide-solution/blob/82aa9f2520681d401ea1e3f7e8b9f559883e74ed/docs/acceptance/graphic-v2-surface-readers-470317e.md
[media-history-report]: https://github.com/machenwenn/slide-solution/blob/82aa9f2520681d401ea1e3f7e8b9f559883e74ed/docs/acceptance/graphic-v2-media-history-afb7564.md
[free-objects-report]: https://github.com/machenwenn/slide-solution/blob/82aa9f2520681d401ea1e3f7e8b9f559883e74ed/docs/acceptance/graphic-free-objects-def1266.md
[collective-report]: https://github.com/machenwenn/slide-solution/blob/82aa9f2520681d401ea1e3f7e8b9f559883e74ed/docs/acceptance/graphic-collective-selection.md
[bundle-report]: https://github.com/machenwenn/slide-solution/blob/82aa9f2520681d401ea1e3f7e8b9f559883e74ed/docs/acceptance/player-bundle/report.md

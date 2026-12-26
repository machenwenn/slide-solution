# Local gesture verification

A temporary Next.js bench was bound to `127.0.0.1:3100` and driven by Playwright Chromium with mouse, keyboard, and CDP touch events. The route and generated `.next` types were removed after the run; no benchmark route is delivered.

## Browser results

- 100 pointer moves produced exactly one commit with final logical delta +60/+30.
- Returning to the initial rectangle produced zero commits.
- Escape produced zero commits and one cancellation callback.
- Five repeated ArrowRight keydown events followed by one keyup formed one commit; Shift+ArrowRight used the 10-unit step.
- Southeast resizing produced one `resize` commit and preserved the opposite corner.
- A CDP touch sequence produced one commit.
- Browser viewport changes at 1280×720, 1920×1080, and 1024×768 produced no writes.
- No browser page errors were recorded.

The bench used a fixed 800×450 logical display rectangle. These results prove event handling, not final responsive application layout. Integrated editor evidence now covers renderer/store behavior, listener cleanup, IME composition, and responsive layout in `docs/acceptance/free-content-layout-acceptance.md`. Second-pointer hardware and physical touch devices remain outside the recorded evidence.

## Automated checks

The recorded change included pure conversion, group-bound, minimum-size, ratio, static overlay, typecheck, strict ESLint, Vitest, and production-build checks. The PR description records the head SHA and historical CI result; current status is maintained in `docs/ci.md`.

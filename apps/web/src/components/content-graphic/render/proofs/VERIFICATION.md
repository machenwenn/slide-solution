# Local renderer verification

A temporary Next.js bench was bound to `127.0.0.1:3101` and driven by Playwright Chromium. The bench route was removed after the run; no demonstration route is delivered.

## Results

- Twelve PNG captures: title, quote, landscape text-image, and portrait text-image at 1280×720, 1920×1080, and 1024×768.
- One additional `media-error-1280x720.png` capture of the local error fallback.
- Delayed media transitioned from `loading` to `ready`.
- Resolver failure rendered `data-media-state="error"` without technical details.
- The 5000-character fixture exposed the `text` id through `onOverflowChange` and `data-overflow`.
- No browser page errors were recorded.
- `landscape-1280x720.png` was visually inspected for readable text, visible image area, 16:9 composition, and absence of blank rendering or obvious clipping.
- PNG dimensions were checked with the `file` command.

The image fixtures use a local 1×1 PNG data URL scaled according to independent landscape/portrait descriptor dimensions. They prove layout, loading, crop geometry, and fallback behavior, not photographic quality. Real media and comparisons between actual editor, projector, and participant screens remain D verification work. Cross-browser and physical mobile checks also remain with D.

## Automated checks

The branch runs shared schema/preset tests, renderer static-markup tests, landscape/portrait geometry tests, fixture validation, typecheck, strict ESLint, the complete Vitest suites, and the production build. The PR description records the head SHA and CI result for those checks.

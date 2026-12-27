# Content graphic renderer

## Public API

`ContentGraphicRenderer` accepts:

- `document`: a validated `contentGraphic.GraphicContentDocument` value (the exclusive V1/V2 union).
- `resolveMedia(assetId, surface)`: returns a promise of `{ assetId, width, height, mime, url }` or `null`. The resolver is the only source of media URLs and dimensions. A mismatched id, invalid dimensions, rejection, or image load error produces the local error fallback.
- `surface`: `editor`, `projector`, `player`, or `thumbnail`; defaults to `editor`.
- `temporaryRects`: optional logical rectangles keyed by element id. They affect rendering only and never mutate the document.
- `temporaryRotations`: optional angles in degrees keyed by element id. They override stored V2 angles for the current editor preview, including an explicit zero, without mutating the document.
- `viewport`: optional available `{ width, height }` in CSS pixels. Without it, the component observes its parent with `ResizeObserver`. The full available area uses `document.background`, while the complete 1600×900 plan is centered with aspect-ratio-preserving letterboxing.
- `className`: optional class for the outer measured container.
- `diagnostics`: optional boolean, defaulting to `true`. `GraphicContentView` disables it for `thumbnail` surfaces so decorative copies cannot be selected as active editor viewports or elements.

On diagnostic surfaces, every element has `data-element-id`. Images additionally expose `data-media-state` as `empty`, `loading`, `ready`, or `error`. Image containers and placeholders are transparent: contain-mode bands and transparent PNG pixels reveal the actual graphic background, while cover retains its local crop mask. Stored focal values still drive legacy cover crops, but the renderer exposes no focal-editing or temporary-focal API. Text keeps its natural line wrapping and may visibly overflow its logical rectangle; only pixels outside the 1600×900 plan are clipped. The component performs no overflow measurement and has no store, socket, mutation, edit handle, or business-network dependency.

V1 keeps its historical image-family/text-family paint order. For V2, DOM order follows `readingOrder` for accessible reading while computed CSS `z-index` values follow `elementOrder` for visual depth; no `zIndex` is persisted. Text and image elements apply their stored `rotation`, or its `temporaryRotations` override, with CSS `rotate(...)` around the center of the unrotated `rect`. Temporary rectangles and rotations are independent editor previews and never leak into thumbnails, projection, player rendering, or stored documents. The logical 1600×900 transform and single plan clip remain unchanged. Valid V2 documents render on editor, projector, player, and thumbnail surfaces. Editor writes remain independently guarded, and session launch requires concordant source and frozen per-element media relations.

The shared package exposes the model as `contentGraphic` and geometry as `imageGeometry`, avoiding root-name collisions.

## Valid example

```tsx
import { contentGraphic } from "@slide-solution/shared";
import { ContentGraphicRenderer } from "./components/content-graphic/render";

const graphic = contentGraphic.createGraphicPreset("text-image", {
  labels: { title: "Localized title", text: "Localized body", imageAlt: "Local image" },
  createId: (role) => `example-${role}`,
});

const resolveMedia = (assetId: string) =>
  Promise.resolve({
    assetId,
    width: 1920,
    height: 1080,
    mime: "image/png",
    url: "/authorized-media-url",
  });

<ContentGraphicRenderer
  document={graphic}
  resolveMedia={resolveMedia}
  viewport={{ width: 1280, height: 720 }}
/>;
```

An image element with `assetId: null` is an explicit transparent empty zone and performs no media request. Empty and whitespace text remain valid, and visual overflow does not block publishing. Media identity mismatch and unavailable referenced media still block launch. Unknown schema versions throw `GraphicValidationError` with `UNSUPPORTED_SCHEMA_VERSION`; unknown fields and invalid rectangles are rejected rather than stripped.

## Fixtures and verification

`createRendererFixtures()` returns fresh typed title, quote, landscape, portrait, and 5000-character long-text fixtures. `resolveFixtureMedia(fixture)` supplies a local data URL; no document contains a URL or binary value.

Run the renderer, geometry, and fixture Vitest suites plus the graphic Playwright suites. They cover editor/projector/player/thumbnail ordering, loading and error fallbacks, write integration, overflow, viewport, privacy, and restart behavior. Historical results and limits are indexed in [Acceptance coverage](../../../../../../docs/acceptance.md); reproduction and output rules are in [Testing and evidence](../../../../../../docs/testing.md). Chromium touch is emulated; physical phones and Safari remain explicit limits.

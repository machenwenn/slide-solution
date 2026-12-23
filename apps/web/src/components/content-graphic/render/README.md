# Content graphic renderer

## Public API

`ContentGraphicRenderer` accepts:

- `document`: a validated `contentGraphic.GraphicContentV1` value.
- `resolveMedia(assetId, surface)`: returns a promise of `{ assetId, width, height, mime, url }` or `null`. The resolver is the only source of media URLs and dimensions. A mismatched id, invalid dimensions, rejection, or image load error produces the local error fallback.
- `surface`: `editor`, `projector`, `player`, or `thumbnail`; defaults to `editor`.
- `temporaryRects`: optional logical rectangles keyed by element id. They affect rendering only and never mutate the document.
- `viewport`: optional available `{ width, height }` in CSS pixels. Without it, the component observes its parent with `ResizeObserver`.
- `onOverflowChange(ids)`: receives text element ids whose content exceeds their logical rectangles after layout and font loading.
- `className`: optional class for the outer measured container.

Every element has `data-element-id`. Images additionally expose `data-media-state` as `empty`, `loading`, `ready`, or `error`. Text elements expose `data-overflow="true"` when measured overflow is present. The component has no store, socket, mutation, edit handle, or business-network dependency.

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
  onOverflowChange={(ids) => console.log(ids)}
/>;
```

An image element with `assetId: null` is an explicit empty editor zone. Publishing validation belongs to D and must require a real asset for the text-image model. Unknown schema versions throw `GraphicValidationError` with `UNSUPPORTED_SCHEMA_VERSION`; unknown fields and invalid rectangles are rejected rather than stripped.

## Fixtures and verification

`createRendererFixtures()` returns fresh typed title, quote, landscape, portrait, and 5000-character long-text fixtures. `resolveFixtureMedia(fixture)` supplies a local data URL; no document contains a URL or binary value.

See `proofs/VERIFICATION.md` for browser results and known limits. Real editor/projector/player comparisons, write integration, visual overflow diagnostics, and cross-browser mobile verification remain D work.

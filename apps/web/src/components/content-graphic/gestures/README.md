# Graphic gesture overlay

## Contract

`GraphicGestureOverlay` is a controlled React layer. It has no store, slide-model, image-geometry, socket, or persistence dependency.

- `items`: ordered from bottom to top. Each item contains `id`, logical `rect`, technical `zone`, minimum and optional maximum dimensions, optional `groupId`, and `operations`. Later items win overlap. `hitTest: false` keeps an item visible without intercepting pointers or focus.
- `selectedId`, `disabled`, and `editingId`: controlled selection and interaction state. Editing and disabled zones do not intercept pointers or focus.
- `viewport`: `logicalSize` plus the actual displayed `content` rectangle in CSS pixels, excluding letterbox bands. Horizontal and vertical scales are converted independently to tolerate real rectangle rounding.
- `scopeId`: slide identity. Changing it or the viewport cancels an active gesture without a commit.
- `lockRatio`: optional frame-ratio lock for pointer resizing. Keyboard resizing remains in the editor properties panel.
- `labels`: accessible background, element, edit, and resize-handle labels supplied by the caller.
- `onSelect(id | null)`: selection changed.
- `onPreview(rectangles)`: temporary rectangles keyed by id. Pointer previews are limited to one animation frame and always start from the gesture's initial rectangles.
- `onCommit({ before, after, kind })`: one command for a completed move or resize. No command is emitted for an unchanged result.
- `onCancel()`: Escape, pointer cancellation, unexpected capture loss, blur, disable, editing, or slide-scope change cancelled a gesture.
- `onEditRequest(id)`: double-click or Enter requested text editing.

Pointer movement starts after 4 displayed pixels. One primary pointer is captured; other pointers are ignored. Resize previews use only the pointer delta from `pointerdown`, so grabbing a target away from its visible center never moves an edge. The eight handles are the four corners and four edge midpoints; their visible squares are 10 CSS pixels inside unchanged 44 CSS pixel targets. Overlapping targets resolve by distance to the handle center, then corners and stable direction order. The central half of an object remains available for movement.

The editor portal is clipped to the measured workspace, not to the slide. A separate plan layer clips background deselection and unselected hit targets to `viewport.content`; the active outline, movement target and handles can extend throughout the workspace. Artwork remains clipped by the renderer. Viewport changes cancel active gestures without writing.

Arrow keys move by 1 logical unit, Shift+arrows by 10. Repeated keys and multiple held arrows form one gesture until all arrow keys are released. Shortcuts are ignored during text entry and IME composition. Background touch scrolling remains enabled; only interactive item cards use `touchAction: none`.

## Integration example

```tsx
const fixture = createGraphicGestureFixture();

<GraphicGestureOverlay
  items={fixture.items}
  selectedId={selectedId}
  viewport={fixture.viewport}
  scopeId={slideId}
  labels={labels}
  onSelect={setSelectedId}
  onPreview={setTemporaryRectangles}
  onCommit={(command) => store.applyRectangles(command.after)}
  onCancel={() => setTemporaryRectangles(null)}
  onEditRequest={(id) => setEditingId(id)}
/>;
```

`createGraphicGestureFixture()` returns a fresh two-item grouped-quote fixture and an 800×450 viewport with a 100×50 origin offset. The application maps `getElementConstraints` results into `GestureItem`, uses the shared technical zone rather than the former column bounds, and keeps temporary gestures outside the document.

## Verification

See `VERIFICATION.md` for the historical controlled-layer proof. Real renderer/store integration, text-editing hit testing, off-plan pointer/keyboard/numeric equivalence, slow-drop launch, and actual editor/projector/player screens are covered by the graphic suites and `docs/acceptance/free-content-layout-acceptance.md`. Physical mobile devices and Safari remain explicit limits.

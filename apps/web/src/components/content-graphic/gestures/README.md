# Graphic gesture overlay

## Contract

`GraphicGestureOverlay` is a controlled React layer. It has no store, slide-model, image-geometry, socket, or persistence dependency.

- `items`: ordered from bottom to top. Each item contains `id`, logical `rect`, technical `zone`, minimum and optional maximum dimensions, optional `groupId`, `rotation`, `coordinateLimit`, and `operations`. Later items win overlap. `hitTest: false` keeps an item visible without intercepting pointers or focus.
- `selectedIds` and `primaryId`: controlled ordered selection and its last intentionally added member. `selectedId` remains a single-selection compatibility alias. `disabled` and `editingId` control interaction; editing and disabled zones do not intercept pointers or focus.
- `viewport`: `logicalSize` plus the actual displayed `content` rectangle in CSS pixels, excluding letterbox bands. Horizontal and vertical scales are converted independently to tolerate real rectangle rounding.
- `scopeId`: slide identity. Changing it or the viewport cancels an active gesture without a commit.
- `lockRatio`: optional frame-ratio lock for pointer resizing. Keyboard resizing remains in the editor properties panel.
- `magnetismEnabled`: optional movement-snapping switch, default `true`. The editor owns this local tool state and keeps it out of the document.
- `labels`: accessible background, element, edit, resize-handle, and rotation-handle labels supplied by the caller.
- `onSelect(id | null, { additive })`: single selection, Shift toggle, or background clearing changed.
- `onSelectMany(ids, primaryId)`: marquee selection changed; `onEscape()` requests the next editing/selection Escape step.
- `onPreview(rectangles, rotations?)`: temporary rectangles and optional angles keyed by id. Pointer previews are limited to one animation frame and always start from the gesture's initial geometry.
- `onCommit({ before, after, kind, beforeRotations?, afterRotations? })`: one command for a completed move, resize, or rotation. Rotation commits include both angle snapshots. No command is emitted for an unchanged result, including a full turn back to the initial angle.
- `onCancel()`: Escape, pointer cancellation, unexpected capture loss, blur, disable, editing, or slide-scope change cancelled a gesture.
- `onEditRequest(id)`: double-click or Enter requested text editing.

Pointer movement starts after 4 displayed pixels. One primary pointer is captured; other pointers are ignored. Resize previews use only the pointer delta from `pointerdown`, so grabbing a target away from its visible center never moves an edge. The eight handles are the four corners and four edge midpoints; their visible squares are 10 CSS pixels inside unchanged 44 CSS pixel targets. Overlapping targets resolve by distance to the handle center, then corners and stable direction order. The central half of an object remains available for movement.

For a single item with `operations.rotate`, a separate circular target sits 32 CSS pixels outward from local north, with a 14 CSS pixel visible circle and a connector. The circle, target and SVG connector share the rotated north normal within 0.5 CSS pixels, and the one-pixel connector is centered on its axis. Rotation uses continuous signed pointer angles, optional 15-degree Shift rounding, and a non-intercepting value display. Releasing Shift restores the free angle; Escape and capture cancellation restore the initial angles. Resize handles and hit targets use the same local rotation axes, while their targets remain fixed in screen pixels. Multiple selection hides rotation and resize controls but retains collective movement.

Desktop background dragging uses the same 4-pixel threshold for a normalized marquee. Shift unions with the fixed pointer-down selection. Membership uses positive-area polygon intersection, including rotated objects, rather than bounding-box contact. Multiple selection shows member outlines and a collective envelope but no resize handles. Pointer-down preserves an existing group for movement; a no-drag click selects only the released member. Collective movement applies one bounded logical delta and deduplicates linked group members.

`sampleGestureMagnetism` snaps pointer movement only. It compares CSS distances independently on both axes, attaches at 5 px or less, holds an existing guide through 8 px, and releases beyond 8 px. Candidates use minimum distance, then plan center, plan edges, and stable object order at equality. Entirely off-plan targets are ignored. A collective drag snaps its envelope, and every sample starts from the initial rectangles and raw pointer coordinates. Alt or `magnetismEnabled={false}` suspends snapping without changing the raw pointer origin. Resize, rotation, numeric fields, and arrow movement do not use this sampler.

At most one dashed, non-intercepting guide is rendered per axis in the editor overlay. Release, Escape, capture cancellation, blur, viewport changes, and slide-scope changes clear it. Guides and temporary rectangles never enter persistence; the completed gesture emits at most one commit, including any snapping correction.

The editor portal is clipped to the measured workspace, not to the slide. A separate plan layer clips background deselection and unselected hit targets to `viewport.content`; the active outline, movement target and handles can extend throughout the workspace. `SlideStage` provides the same selection-clearing command on workspace margins outside the slide, but only for a primary press that starts and ends on the workspace itself. Object gestures, portals, scrolling, pointer cancellation and interactive layers never trigger that margin path. Artwork remains clipped by the renderer. Viewport changes cancel active gestures without writing.

Arrow keys move the selected group by 1 logical unit, Shift+arrows by 10. Repeated keys and multiple held arrows form one gesture until all arrow keys are released. Escape cancels the active gesture before the caller leaves editing or clears selection. Shortcuts are ignored during text entry, IME composition and modal layers. Background touch scrolling remains enabled; only interactive item cards use `touchAction: none`.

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

`createGraphicGestureFixture()` returns a fresh two-item grouped-quote fixture and an 800×450 viewport with a 100×50 origin offset. The application maps `getElementConstraints` results into `GestureItem`, uses the shared technical zone rather than the former column bounds, enables magnetism only for V2 stages, and keeps temporary gestures outside the document. V1 stages pass `magnetismEnabled={false}` so their historical free movement is unchanged. The rectangle-only example remains valid for move and resize; rotation integrations also forward the second `onPreview` argument and apply `afterRotations` with `contentGraphic.patchGraphicRotations` on commit.

## Verification

Run the gesture and stage Vitest suites plus the graphic Playwright suites. They cover controlled-layer commits and cancellation, renderer/store integration, text-editing hit testing, off-plan pointer/keyboard/numeric equivalence, slow-drop launch, collective selection, arrangement and distribution, CSS-pixel magnetism thresholds at three scales and two screen densities, 30 round trips without oscillation, touch input, and actual editor/projector/player screens. Historical results and limits are indexed in [Acceptance coverage](../../../../../../docs/acceptance.md); reproduction and output rules are in [Testing and evidence](../../../../../../docs/testing.md). Physical mobile devices, second-pointer hardware, and Safari remain explicit limits.

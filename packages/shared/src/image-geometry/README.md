# Image geometry

Pure TypeScript calculations used by the graphic editor and renderer. This module has no browser, network, storage, binary-processing, or slide-model dependency. The package-level shared index exports it as `imageGeometry`.

## Coordinates and validation

`Size`, `Rect`, and `Point` have readonly properties. The origin is the top-left corner, x increases to the right, and y increases downwards. Rectangle and point coordinates may be negative. Widths, heights, and scales must be finite and strictly positive; every supplied number must be finite.

Invalid inputs and results that overflow, underflow, or otherwise become non-finite or non-positive throw `RangeError`. Calculations use JavaScript numbers directly, with no intermediate rounding.

## Placement

```ts
placeImage(source: Size, frame: Rect, mode: "contain" | "cover", focal?: Point): ImagePlacement
```

The returned `source` is the visible source rectangle in image pixels, `destination` is its destination rectangle, and `scale` is the uniform scale factor. The optional focal point is normalized and defaults to `{ x: 0.5, y: 0.5 }`.

- `contain` keeps the complete source visible and centers its destination inside the frame. The focal point does not affect the result.
- `cover` fills the complete frame. It centers the visible source window on the focal point, clamps each finite focal coordinate to `[0, 1]`, and then bounds the window to the source image.

For a 1600 × 900 source and a 400 × 400 frame at `(0, 0)`:

| Mode | Focal | Source rectangle | Destination rectangle | Scale |
| --- | --- | --- | --- | --- |
| `contain` | ignored | `(0, 0, 1600, 900)` | `(0, 87.5, 400, 225)` | `0.25` |
| `cover` | centered | `(350, 0, 900, 900)` | `(0, 0, 400, 400)` | `400 / 900` |
| `cover` | right edge | `(700, 0, 900, 900)` | `(0, 0, 400, 400)` | `400 / 900` |

## Cropping and normalized rectangles

`NormalizedRect` is also readonly. Its coordinates and dimensions are fractions of the original source width and height.

```ts
sourceRectToNormalized(rect: Rect, source: Size): NormalizedRect
normalizedRectToSource(rect: NormalizedRect, source: Size): Rect
```

Both conversions require a positive-area crop contained by the source. Pixel crops must stay inside `(0, 0, source.width, source.height)`; normalized crops must stay inside `(0, 0, 1, 1)`. Empty, non-finite, and overflowing crops throw `RangeError`.

Boundary checks tolerate `32 * Number.EPSILON`, scaled by the largest involved magnitude (with a minimum of 1), to absorb a few ulps of arithmetic drift. This tolerance applies only to comparisons: returned coordinates are not rounded, snapped, or clamped. Material overflows remain invalid.

## Point conversion

```ts
sourcePointToDestination(point: Point, placement: ImagePlacement): Point | null
destinationPointToSource(point: Point, placement: ImagePlacement): Point | null
```

These functions use the visible source rectangle, destination rectangle, and uniform scale returned by `placeImage`. Points outside the relevant rectangle return `null`; this includes the empty bands around a `contain` destination. Points on any edge are included. Mapping clamps only roundoff at an already-validated destination or source boundary, and non-finite inputs or results throw `RangeError`.

## Deterministic property coverage

`properties.test.ts` uses a fixed matrix of landscape, portrait, square, equal-ratio, fractional, offset, extreme-ratio, and very small geometries. It has no random input and needs no property-testing dependency. The suite checks:

- uniform scale and absence of deformation;
- source inclusion, `contain` conservation, and integral `cover` frame coverage;
- source/destination coordinate round trips, including edges and exterior `null` results;
- normalized crop round trips at original and doubled resolutions;
- stable normalized geometry under resolution and uniform scale changes;
- input and placement immutability;
- invalid numeric inputs and the documented numerical examples.

## Tests

```sh
pnpm --filter @slide-solution/shared exec vitest run src/image-geometry
```

Vitest discovers the colocated `*.test.ts` files with the existing Node configuration. No configuration or dependency changes are needed.

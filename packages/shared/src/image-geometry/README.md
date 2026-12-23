# Image geometry

Pure TypeScript calculations for a future HTML image editor. This module has no browser, network, storage, binary-processing, or slide-model dependency. It is not exported from the package-level shared index yet.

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

## Tests

```sh
pnpm --filter @slide-solution/shared exec vitest run src/image-geometry
```

Vitest discovers the colocated `*.test.ts` files with the existing Node configuration. No configuration or dependency changes are needed.

import type { ImageFitMode, ImagePlacement, Point, Rect, Size } from "./types";
import { assertPoint, assertPositive, assertRect, assertSize } from "./validation";

const DEFAULT_FOCAL: Point = { x: 0.5, y: 0.5 };

function makePlacement(source: Rect, destination: Rect, scale: number): ImagePlacement {
  assertRect(source);
  assertRect(destination);
  assertPositive(scale, "scale");
  return { source, destination, scale };
}

function contain(source: Size, frame: Rect): ImagePlacement {
  const widthScale = frame.width / source.width;
  const heightScale = frame.height / source.height;
  const scale = Math.min(widthScale, heightScale);
  assertPositive(scale, "scale");

  let destination: Rect;
  if (widthScale === heightScale) {
    destination = { x: frame.x, y: frame.y, width: frame.width, height: frame.height };
  } else if (widthScale < heightScale) {
    const height = source.height * scale;
    destination = {
      x: frame.x,
      y: frame.y + (frame.height - height) / 2,
      width: frame.width,
      height,
    };
  } else {
    const width = source.width * scale;
    destination = {
      x: frame.x + (frame.width - width) / 2,
      y: frame.y,
      width,
      height: frame.height,
    };
  }

  return makePlacement(
    { x: 0, y: 0, width: source.width, height: source.height },
    destination,
    scale,
  );
}

function clamp(value: number, minimum: number, maximum: number): number {
  return Math.min(maximum, Math.max(minimum, value));
}

function cover(source: Size, frame: Rect, focal: Point): ImagePlacement {
  const widthScale = frame.width / source.width;
  const heightScale = frame.height / source.height;
  const scale = Math.max(widthScale, heightScale);
  assertPositive(scale, "scale");

  let visibleWidth: number;
  let visibleHeight: number;
  if (widthScale === heightScale) {
    visibleWidth = source.width;
    visibleHeight = source.height;
  } else if (widthScale > heightScale) {
    visibleWidth = source.width;
    visibleHeight = Math.min(source.height, frame.height / scale);
  } else {
    visibleWidth = Math.min(source.width, frame.width / scale);
    visibleHeight = source.height;
  }
  assertPositive(visibleWidth, "visible source width");
  assertPositive(visibleHeight, "visible source height");

  const focalX = clamp(focal.x, 0, 1);
  const focalY = clamp(focal.y, 0, 1);
  const maximumX = Math.max(0, source.width - visibleWidth);
  const maximumY = Math.max(0, source.height - visibleHeight);
  const x = clamp(focalX * source.width - visibleWidth / 2, 0, maximumX);
  const y = clamp(focalY * source.height - visibleHeight / 2, 0, maximumY);

  return makePlacement(
    { x, y, width: visibleWidth, height: visibleHeight },
    { x: frame.x, y: frame.y, width: frame.width, height: frame.height },
    scale,
  );
}

export function placeImage(
  source: Size,
  frame: Rect,
  mode: ImageFitMode,
  focal: Point = DEFAULT_FOCAL,
): ImagePlacement {
  assertSize(source);
  assertRect(frame);
  assertPoint(focal);

  if (mode === "contain") {
    return contain(source, frame);
  }
  if (mode === "cover") {
    return cover(source, frame, focal);
  }
  throw new RangeError("Unsupported image fit mode");
}

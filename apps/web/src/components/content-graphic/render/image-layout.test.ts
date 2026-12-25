import { contentGraphic } from "@slide-solution/shared";
import { describe, expect, it } from "vitest";
import { computeGraphicImageLayout } from "./image-layout";

function imageElement(fit: "contain" | "cover") {
  const graphic = contentGraphic.createGraphicPreset("text-image", {
    labels: { title: "Title", text: "Text" },
    createId: (role) => role,
  });
  const element = Object.values(graphic.elements).find((candidate) => candidate.kind === "image");
  if (!element || element.kind !== "image") throw new Error("Missing image");
  return { ...element, fit };
}

const frame = { x: 840, y: 232, width: 680, height: 600 };

describe("graphic image layout", () => {
  it("contains a landscape image with proportional letterboxing", () => {
    const layout = computeGraphicImageLayout(imageElement("contain"), frame, { width: 1920, height: 1080 });
    expect(layout.image.width).toBeCloseTo(680);
    expect(layout.image.height).toBeCloseTo(382.5);
    expect(layout.image.x).toBeCloseTo(0);
    expect(layout.image.y).toBeCloseTo(108.75);
  });

  it("contains a portrait image without distortion", () => {
    const layout = computeGraphicImageLayout(imageElement("contain"), frame, { width: 1080, height: 1920 });
    expect(layout.image.width).toBeCloseTo(337.5);
    expect(layout.image.height).toBeCloseTo(600);
    expect(layout.image.x).toBeCloseTo(171.25);
    expect(layout.image.y).toBeCloseTo(0);
  });

  it("retains legacy off-center cover crops without mutating their focal values", () => {
    const legacy = { ...imageElement("cover"), focal: { x: 0.75, y: 0.75 } };
    const landscape = computeGraphicImageLayout(legacy, frame, { width: 1920, height: 1080 });
    expect(landscape.image.x).toBeCloseTo(-386.6667, 3);
    expect(landscape.image.y).toBeCloseTo(0, 3);
    const portrait = computeGraphicImageLayout(legacy, frame, { width: 1000, height: 1000 });
    expect(portrait.image.x).toBeCloseTo(0, 3);
    expect(portrait.image.y).toBeCloseTo(-80, 3);
    expect(legacy.focal).toEqual({ x: 0.75, y: 0.75 });
  });

  it.each([
    ["landscape", { width: 1920, height: 1080 }],
    ["portrait", { width: 1080, height: 1920 }],
  ])("covers the frame with a %s source and a masked crop", (_label, source) => {
    const layout = computeGraphicImageLayout(imageElement("cover"), frame, source);
    expect(layout.image.width).toBeGreaterThanOrEqual(frame.width);
    expect(layout.image.height).toBeGreaterThanOrEqual(frame.height);
    expect(layout.image.width / layout.image.height).toBeCloseTo(source.width / source.height);
    expect(layout.image.x).toBeLessThanOrEqual(0);
    expect(layout.image.y).toBeLessThanOrEqual(0);
    expect(layout.image.x + layout.image.width).toBeGreaterThanOrEqual(frame.width);
    expect(layout.image.y + layout.image.height).toBeGreaterThanOrEqual(frame.height);
  });
});

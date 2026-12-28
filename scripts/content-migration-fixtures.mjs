import { contentDataFromGraphic, contentGraphic } from "../packages/shared/src/index.ts";

export function titleV1(prefix) {
  return contentDataFromGraphic(contentGraphic.createGraphicPreset("title", {
    labels: { title: "Synthetic title", subtitle: "Synthetic body" },
    createId: (role) => `${prefix}-${role}`,
  }));
}

export function titleV2(prefix) {
  const source = contentGraphic.createGraphicPreset("title", {
    labels: { title: "Current title", subtitle: "Current body" },
    createId: (role) => `${prefix}-${role}`,
  });
  return contentDataFromGraphic(contentGraphic.convertGraphicV1ToV2(source));
}

export function mediaV1(prefix, assetId) {
  const preset = contentGraphic.createGraphicPreset("text-image", {
    labels: { title: "Synthetic title", text: "Synthetic body", imageAlt: "Synthetic alt" },
    createId: (role) => `${prefix}-${role}`,
  });
  const image = Object.values(preset.elements).find((element) => element.role === "image");
  if (image?.kind !== "image") throw new Error("Missing synthetic image");
  return contentDataFromGraphic(contentGraphic.validateGraphic({
    ...preset,
    elements: { ...preset.elements, [image.id]: { ...image, assetId } },
  }));
}

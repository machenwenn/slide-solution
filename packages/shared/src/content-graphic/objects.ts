import { GRAPHIC_ROLE_MINIMUMS } from "./constraints";
import {
  GRAPHIC_ELEMENTS_MAX,
  GRAPHIC_IMAGES_MAX,
  graphicContentV2Schema,
  type GraphicContentV2,
  type GraphicContentV2Element,
} from "./document-v2";
import { paragraphsFromText } from "./presets";
import {
  GRAPHIC_SURFACE_HEIGHT,
  GRAPHIC_SURFACE_WIDTH,
  type GraphicRect,
} from "./schema";

export interface GraphicObjectInsertion {
  readonly graphic: GraphicContentV2;
  readonly elementId: string;
}

export interface GraphicImageDescriptor {
  readonly assetId: string;
  readonly width: number;
  readonly height: number;
}

export interface InsertGraphicTextOptions {
  readonly text?: string;
}

function assertNewIdentity(graphic: GraphicContentV2, elementId: string): void {
  if (graphic.elements[elementId]) {
    throw new RangeError(`Graphic element identity already exists: ${elementId}`);
  }
}

function assertCapacity(graphic: GraphicContentV2, kind: "text" | "image"): void {
  if (Object.keys(graphic.elements).length >= GRAPHIC_ELEMENTS_MAX) {
    throw new RangeError(`GraphicContentV2 supports at most ${GRAPHIC_ELEMENTS_MAX} elements`);
  }
  if (kind === "image") {
    const count = Object.values(graphic.elements).filter((element) => element.kind === "image").length;
    if (count >= GRAPHIC_IMAGES_MAX) {
      throw new RangeError(`GraphicContentV2 supports at most ${GRAPHIC_IMAGES_MAX} image elements`);
    }
  }
}

function sameRect(left: GraphicRect, right: GraphicRect): boolean {
  return left.x === right.x && left.y === right.y &&
    left.width === right.width && left.height === right.height;
}

function cascadedRect(graphic: GraphicContentV2, base: GraphicRect): GraphicRect {
  let candidate = base;
  for (let attempt = 0; attempt < 6; attempt += 1) {
    candidate = {
      ...base,
      x: base.x + attempt * 24,
      y: base.y + attempt * 24,
    };
    if (!Object.values(graphic.elements).some((element) => sameRect(element.rect, candidate))) {
      return candidate;
    }
  }
  return candidate;
}

function centeredRect(width: number, height: number): GraphicRect {
  return {
    x: (GRAPHIC_SURFACE_WIDTH - width) / 2,
    y: (GRAPHIC_SURFACE_HEIGHT - height) / 2,
    width,
    height,
  };
}

function imageRect(descriptor: GraphicImageDescriptor): GraphicRect {
  if (!Number.isFinite(descriptor.width) || !Number.isFinite(descriptor.height) ||
    descriptor.width <= 0 || descriptor.height <= 0) {
    throw new RangeError("Image dimensions must be positive and finite");
  }
  const minimum = GRAPHIC_ROLE_MINIMUMS.image;
  const scale = Math.max(
    Math.min(800 / descriptor.width, 500 / descriptor.height),
    minimum.width / descriptor.width,
    minimum.height / descriptor.height,
  );
  return centeredRect(descriptor.width * scale, descriptor.height * scale);
}

function textStyle(graphic: GraphicContentV2) {
  const template = graphic.readingOrder
    .map((id) => graphic.elements[id])
    .find((element) => element?.kind === "text");
  return {
    fontSize: template?.kind === "text" ? template.fontSize : 32,
    color: template?.kind === "text" ? template.color : "#282E3E",
    align: template?.kind === "text" ? template.align : "left" as const,
    fontFamily: "dm-sans" as const,
    lineHeight: template?.kind === "text" ? template.lineHeight : 1.2,
  };
}

export function createEmptyGraphicV2(): GraphicContentV2 {
  return graphicContentV2Schema.parse({
    schemaVersion: 2,
    background: "#FFFFFF",
    elements: {},
    elementOrder: [],
    readingOrder: [],
  });
}

export function insertGraphicText(
  input: GraphicContentV2,
  elementId: string,
  options: InsertGraphicTextOptions = {},
): GraphicObjectInsertion {
  const graphic = graphicContentV2Schema.parse(input);
  assertNewIdentity(graphic, elementId);
  assertCapacity(graphic, "text");
  const element: GraphicContentV2Element = {
    id: elementId,
    kind: "text",
    role: "text",
    rect: cascadedRect(graphic, centeredRect(640, 120)),
    paragraphs: paragraphsFromText(options.text ?? ""),
    ...textStyle(graphic),
    rotation: 0,
  };
  return {
    graphic: graphicContentV2Schema.parse({
      ...graphic,
      elements: { ...graphic.elements, [elementId]: element },
      elementOrder: [...graphic.elementOrder, elementId],
      readingOrder: [...graphic.readingOrder, elementId],
    }),
    elementId,
  };
}

export function insertGraphicImage(
  input: GraphicContentV2,
  elementId: string,
  descriptor: GraphicImageDescriptor | null = null,
): GraphicObjectInsertion {
  const graphic = graphicContentV2Schema.parse(input);
  assertNewIdentity(graphic, elementId);
  assertCapacity(graphic, "image");
  const element: GraphicContentV2Element = {
    id: elementId,
    kind: "image",
    role: "image",
    rect: cascadedRect(graphic, descriptor ? imageRect(descriptor) : centeredRect(640, 360)),
    assetId: descriptor?.assetId ?? null,
    alt: "",
    fit: "contain",
    focal: { x: 0.5, y: 0.5 },
    rotation: 0,
  };
  const firstText = graphic.elementOrder.findIndex((id) => graphic.elements[id]?.kind === "text");
  const paintIndex = firstText < 0 ? graphic.elementOrder.length : firstText;
  const elementOrder = [...graphic.elementOrder];
  elementOrder.splice(paintIndex, 0, elementId);
  return {
    graphic: graphicContentV2Schema.parse({
      ...graphic,
      elements: { ...graphic.elements, [elementId]: element },
      elementOrder,
      readingOrder: [...graphic.readingOrder, elementId],
    }),
    elementId,
  };
}

function copiedElement(
  source: GraphicContentV2Element,
  elementId: string,
  rect: GraphicRect,
): GraphicContentV2Element {
  if (source.kind === "image") {
    return { ...source, id: elementId, rect, focal: { ...source.focal } };
  }
  const copy = {
    ...source,
    id: elementId,
    rect,
    paragraphs: source.paragraphs.map((paragraph) => ({
      segments: paragraph.segments.map((segment) => ({ ...segment })),
    })),
  };
  delete copy.linkedQuote;
  return copy;
}

export function duplicateGraphicElement(
  input: GraphicContentV2,
  sourceId: string,
  elementId: string,
): GraphicObjectInsertion {
  const graphic = graphicContentV2Schema.parse(input);
  const source = graphic.elements[sourceId];
  if (!source) throw new RangeError(`Unknown graphic element: ${sourceId}`);
  assertNewIdentity(graphic, elementId);
  assertCapacity(graphic, source.kind);
  const rect = cascadedRect(graphic, {
    ...source.rect,
    x: source.rect.x + 24,
    y: source.rect.y + 24,
  });
  const insertAfter = (order: readonly string[]) => {
    const next = [...order];
    next.splice(next.indexOf(sourceId) + 1, 0, elementId);
    return next;
  };
  return {
    graphic: graphicContentV2Schema.parse({
      ...graphic,
      elements: { ...graphic.elements, [elementId]: copiedElement(source, elementId, rect) },
      elementOrder: insertAfter(graphic.elementOrder),
      readingOrder: insertAfter(graphic.readingOrder),
    }),
    elementId,
  };
}

export interface GraphicObjectDuplication {
  readonly graphic: GraphicContentV2;
  readonly elementIds: readonly string[];
  readonly sourceToElementId: Readonly<Record<string, string>>;
}

export function duplicateGraphicElements(
  input: GraphicContentV2,
  sourceIds: readonly string[],
  elementIds: readonly string[],
): GraphicObjectDuplication {
  const graphic = graphicContentV2Schema.parse(input);
  const sources = [...new Set(sourceIds)];
  if (sources.length !== sourceIds.length) throw new RangeError("Duplicate source element identity");
  if (sources.length !== elementIds.length) throw new RangeError("One fresh identity is required per source");
  const freshIds = [...new Set(elementIds)];
  if (freshIds.length !== elementIds.length) throw new RangeError("Duplicate fresh element identity");
  if (sources.length === 1) {
    const duplicated = duplicateGraphicElement(graphic, sources[0] as string, elementIds[0] as string);
    return {
      graphic: duplicated.graphic,
      elementIds: [duplicated.elementId],
      sourceToElementId: { [sources[0] as string]: duplicated.elementId },
    };
  }
  for (const sourceId of sources) {
    if (!graphic.elements[sourceId]) throw new RangeError(`Unknown graphic element: ${sourceId}`);
  }
  for (const elementId of elementIds) assertNewIdentity(graphic, elementId);
  if (Object.keys(graphic.elements).length + sources.length > GRAPHIC_ELEMENTS_MAX) {
    throw new RangeError(`GraphicContentV2 supports at most ${GRAPHIC_ELEMENTS_MAX} elements`);
  }
  const imageCount = Object.values(graphic.elements).filter((element) => element.kind === "image").length;
  const copiedImageCount = sources.filter((id) => graphic.elements[id]?.kind === "image").length;
  if (imageCount + copiedImageCount > GRAPHIC_IMAGES_MAX) {
    throw new RangeError(`GraphicContentV2 supports at most ${GRAPHIC_IMAGES_MAX} image elements`);
  }
  const sourceToElementId = Object.fromEntries(sources.map((id, index) => [id, elementIds[index] as string]));
  const elements = { ...graphic.elements };
  for (const sourceId of sources) {
    const source = graphic.elements[sourceId];
    const elementId = sourceToElementId[sourceId];
    if (!source || !elementId) throw new RangeError(`Unknown graphic element: ${sourceId}`);
    elements[elementId] = copiedElement(source, elementId, {
      ...source.rect,
      x: source.rect.x + 24,
      y: source.rect.y + 24,
    });
  }
  const insertCopies = (order: readonly string[]) => order.flatMap((id) => {
    const elementId = sourceToElementId[id];
    return elementId ? [id, elementId] : [id];
  });
  return {
    graphic: graphicContentV2Schema.parse({
      ...graphic,
      elements,
      elementOrder: insertCopies(graphic.elementOrder),
      readingOrder: insertCopies(graphic.readingOrder),
    }),
    elementIds: [...elementIds],
    sourceToElementId,
  };
}

export function deleteGraphicElement(input: GraphicContentV2, elementId: string): GraphicContentV2 {
  const graphic = graphicContentV2Schema.parse(input);
  if (!graphic.elements[elementId]) throw new RangeError(`Unknown graphic element: ${elementId}`);
  const elements = Object.fromEntries(Object.entries(graphic.elements).flatMap(([id, element]) => {
    if (id === elementId) return [];
    if (element.kind === "text" && element.linkedQuote &&
      (element.linkedQuote.quoteId === elementId || element.linkedQuote.attributionId === elementId)) {
      const copy = { ...element };
      delete copy.linkedQuote;
      return [[id, copy]];
    }
    return [[id, element]];
  })) as GraphicContentV2["elements"];
  return graphicContentV2Schema.parse({
    ...graphic,
    elements,
    elementOrder: graphic.elementOrder.filter((id) => id !== elementId),
    readingOrder: graphic.readingOrder.filter((id) => id !== elementId),
  });
}

export function deleteGraphicElements(
  input: GraphicContentV2,
  elementIds: readonly string[],
): GraphicContentV2 {
  const ids = [...new Set(elementIds)];
  if (ids.length === 0) return input;
  return ids.reduce(
    (graphic, elementId) => deleteGraphicElement(graphic, elementId),
    graphicContentV2Schema.parse(input),
  );
}

export function recenterGraphicElement(input: GraphicContentV2, elementId: string): GraphicContentV2 {
  const graphic = graphicContentV2Schema.parse(input);
  const element = graphic.elements[elementId];
  if (!element) throw new RangeError(`Unknown graphic element: ${elementId}`);
  const x = (GRAPHIC_SURFACE_WIDTH - element.rect.width) / 2;
  const y = (GRAPHIC_SURFACE_HEIGHT - element.rect.height) / 2;
  if (element.rect.x === x && element.rect.y === y) return input;
  return graphicContentV2Schema.parse({
    ...graphic,
    elements: {
      ...graphic.elements,
      [elementId]: { ...element, rect: { ...element.rect, x, y } },
    },
  });
}

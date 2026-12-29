import {
  contentDataFromGraphic,
  contentGraphic,
  INPUT_TRANSPORT_MAX_BYTES,
} from "../../packages/shared/src/index.ts";

export const COMPOSITION_SCENARIOS = ["simple", "intermediate", "limit", "dense", "overlap", "media"];
export const STRESS_SIZES = [64, 128, 256];

function text(graphic, id, value, rect, rotation = 0) {
  const inserted = contentGraphic.insertGraphicText(graphic, id, { text: value }).graphic;
  return {
    ...inserted,
    elements: {
      ...inserted.elements,
      [id]: { ...inserted.elements[id], rect, rotation },
    },
  };
}

function image(graphic, id, assetId, rect, rotation = 0) {
  const inserted = contentGraphic.insertGraphicImage(
    graphic,
    id,
    assetId ? { assetId, width: 1600, height: 900 } : null,
  ).graphic;
  return {
    ...inserted,
    elements: {
      ...inserted.elements,
      [id]: { ...inserted.elements[id], rect, rotation, alt: `Benchmark ${id}` },
    },
  };
}

function gridRect(index, width = 280, height = 140) {
  const column = index % 4;
  const row = Math.floor(index / 4) % 4;
  return { x: 40 + column * 385, y: 35 + row * 205, width, height };
}

function finish(graphic, ids) {
  return contentGraphic.graphicContentV2Schema.parse({
    ...graphic,
    background: "#FFFFFF",
    elementOrder: ids,
    readingOrder: ids,
  });
}

function addTexts(graphic, count, prefix = "text", dense = false) {
  const ids = [];
  for (let index = 0; index < count; index += 1) {
    const id = `${prefix}-${index}`;
    ids.push(id);
    const value = dense
      ? `FR ${index} — accentué; DE ${index} — Größe; ZH ${index} — 中文内容; `
      : `Benchmark ${prefix} ${index} é和 😀`;
    graphic = text(graphic, id, value, gridRect(index), dense ? (index % 4) * 15 : 0);
    if (dense) {
      graphic.elements[id].paragraphs = [
        { segments: [
          { text: `Français ${index} avec accents : éàç. `, bold: true, italic: false },
          { text: `Deutsch ${index} mit Größe und Straße. `, bold: false, italic: true },
          { text: `中文段落 ${index}，用于密集文本测量。`, bold: false, italic: false },
        ] },
        { segments: [{ text: `Second paragraph ${index} — deuxième paragraphe — Zweiter Absatz.`, bold: false, italic: false }] },
      ];
    }
  }
  return { graphic, ids };
}

function addImages(graphic, count, assetIds, startIndex = 0, prefix = "image") {
  const ids = [];
  const assets = [assetIds.png, assetIds.png, assetIds.webp, assetIds.gif, assetIds.large];
  for (let index = 0; index < count; index += 1) {
    const id = `${prefix}-${index}`;
    ids.push(id);
    const assetId = assets[(index + startIndex) % assets.length] ?? assetIds.png ?? null;
    graphic = image(graphic, id, assetId, gridRect(index + startIndex, 300, 170), index % 3 === 0 ? 30 : 0);
  }
  return { graphic, ids };
}

export function createGraphicComposition(scenario, assetIds = {}) {
  if (!COMPOSITION_SCENARIOS.includes(scenario)) throw new Error(`Unknown composition: ${scenario}`);
  let graphic = contentGraphic.createEmptyGraphicV2();
  let ids = [];
  if (scenario === "simple") {
    const texts = addTexts(graphic, 4);
    graphic = texts.graphic;
    ids = [...texts.ids];
    const images = addImages(graphic, 1, assetIds, 4);
    graphic = images.graphic;
    ids.push(...images.ids);
  } else if (scenario === "intermediate") {
    const texts = addTexts(graphic, 12);
    graphic = texts.graphic;
    ids = [...texts.ids];
    const images = addImages(graphic, 4, assetIds, 12);
    graphic = images.graphic;
    ids.push(...images.ids);
    for (const id of ids) graphic.elements[id].rotation = 0;
    for (const id of ids.slice(0, 4)) graphic.elements[id].rotation = 45;
  } else if (scenario === "limit") {
    const texts = addTexts(graphic, 24);
    graphic = texts.graphic;
    ids = [...texts.ids];
    const images = addImages(graphic, 8, assetIds, 0);
    graphic = images.graphic;
    ids.push(...images.ids);
    for (const id of ids.slice(0, 4)) graphic.elements[id].rotation = 45;
  } else if (scenario === "dense") {
    const texts = addTexts(graphic, 32, "dense", true);
    graphic = texts.graphic;
    ids = [...texts.ids];
  } else if (scenario === "overlap") {
    const texts = addTexts(graphic, 24, "overlap");
    graphic = texts.graphic;
    ids = [...texts.ids];
    const images = addImages(graphic, 8, assetIds, 0, "overlap-image");
    graphic = images.graphic;
    ids.push(...images.ids);
    ids.forEach((id, index) => {
      if (index < 16) {
        graphic.elements[id].rect = { x: 420, y: 300, width: 420, height: 220 };
        graphic.elements[id].rotation = (index % 4) * 15;
      } else if (index >= ids.length - 4) {
        const offIndex = index - (ids.length - 4);
        graphic.elements[id].rect = { x: -240 - offIndex * 60, y: 720 + offIndex * 30, width: 280, height: 140 };
        graphic.elements[id].rotation = 30;
      }
    });
  } else {
    const texts = addTexts(graphic, 4, "media");
    graphic = texts.graphic;
    ids = [...texts.ids];
    const images = addImages(graphic, 8, assetIds, 0, "media-image");
    graphic = images.graphic;
    ids.push(...images.ids);
  }
  return finish(graphic, ids);
}

export function createSyntheticStressComposition(count, variant = "mixed") {
  if (!STRESS_SIZES.includes(count)) throw new Error(`Unsupported stress size: ${count}`);
  const base = createGraphicComposition(variant === "text" ? "dense" : "limit", {
    png: "synthetic-shared-image",
    webp: "synthetic-shared-image",
    gif: "synthetic-shared-image",
    large: "synthetic-shared-image",
  });
  const elements = { ...base.elements };
  const ids = [...base.elementOrder];
  const template = base.elements[base.elementOrder[0]];
  while (ids.length < count) {
    const index = ids.length;
    const id = `stress-${index}`;
    const useText = variant === "text" || index % 4 !== 0;
    const source = useText ? template : base.elements[base.elementOrder.find((key) => base.elements[key].kind === "image")];
    elements[id] = {
      ...structuredClone(source),
      id,
      rect: gridRect(index),
      rotation: index % 4 === 0 ? 30 : 0,
    };
    ids.push(id);
  }
  return { ...base, elements, elementOrder: ids, readingOrder: ids };
}

export function compositionTransportBytes(graphic) {
  return Buffer.byteLength(JSON.stringify(contentDataFromGraphic(graphic)), "utf8");
}

export function assertLegalComposition(graphic, expectedObjects) {
  const parsed = contentGraphic.graphicContentV2Schema.parse(graphic);
  const objects = Object.keys(parsed.elements).length;
  if (objects !== expectedObjects) throw new Error(`Expected ${expectedObjects} objects, received ${objects}`);
  const images = Object.values(parsed.elements).filter((element) => element.kind === "image").length;
  if (images > contentGraphic.GRAPHIC_IMAGES_MAX) throw new Error("Too many images");
  const bytes = compositionTransportBytes(parsed);
  if (bytes > INPUT_TRANSPORT_MAX_BYTES) throw new Error(`Composition transport is ${bytes} bytes`);
  return { objects, images, bytes };
}

export function percentile(values, fraction) {
  if (values.length === 0) return null;
  const sorted = [...values].sort((left, right) => left - right);
  const position = (sorted.length - 1) * fraction;
  const lower = Math.floor(position);
  const upper = Math.ceil(position);
  if (lower === upper) return sorted[lower];
  return sorted[lower] + (sorted[upper] - sorted[lower]) * (position - lower);
}

export function summarizeSamples(samples) {
  const values = samples.filter((value) => Number.isFinite(value));
  return {
    count: values.length,
    errors: samples.length - values.length,
    p50: percentile(values, 0.5),
    p95: percentile(values, 0.95),
    max: values.length > 0 ? Math.max(...values) : null,
  };
}

export function capacityDecision({ comparable, functionalAcceptance, stressScope }) {
  if (!comparable || !functionalAcceptance || stressScope !== "complete-production") {
    return {
      decision: "maintain-32",
      capacityChange: false,
      reason: "The evidence is not a complete comparable production measurement; no capacity increase is authorized.",
    };
  }
  return {
    decision: "separate-review-required",
    capacityChange: false,
    reason: "A favorable measurement only permits a separate progressive-capacity review; it does not activate a new limit.",
  };
}

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { contentGraphic, INPUT_TRANSPORT_MAX_BYTES } from "../../packages/shared/src/index.ts";
import {
  COMPOSITION_SCENARIOS,
  STRESS_SIZES,
  assertLegalComposition,
  capacityDecision,
  compositionTransportBytes,
  createGraphicComposition,
  createSyntheticStressComposition,
  percentile,
  summarizeSamples,
} from "./graphic-composition-fixtures.mjs";

const assets = { png: "png-asset", webp: "webp-asset", gif: "gif-asset", large: "large-asset" };
const expected = { simple: 5, intermediate: 16, limit: 32, dense: 32, overlap: 32, media: 12 };

describe("graphic composition fixtures", () => {
  it("keeps every browser scenario legal, deterministic, and below transport limits", () => {
    for (const scenario of COMPOSITION_SCENARIOS) {
      const first = createGraphicComposition(scenario, assets);
      const second = createGraphicComposition(scenario, assets);
      assert.deepEqual(first, second);
      const fixture = assertLegalComposition(first, expected[scenario]);
      assert.equal(fixture.objects, expected[scenario]);
      assert.ok(fixture.bytes <= INPUT_TRANSPORT_MAX_BYTES);
      assert.equal(compositionTransportBytes(first), fixture.bytes);
    }
  });

  it("covers multilingual density, coincident objects, off-plan objects, and repeated media", () => {
    const dense = createGraphicComposition("dense", assets);
    assert.ok(Object.values(dense.elements).some((element) => element.paragraphs?.some((paragraph) =>
      paragraph.segments.some((segment) => segment.text.includes("中文")),
    )));
    const overlap = createGraphicComposition("overlap", assets);
    const coincident = overlap.elementOrder.slice(0, 16).map((id) => overlap.elements[id].rect);
    assert.equal(new Set(coincident.map((rect) => JSON.stringify(rect))).size, 1);
    assert.ok(overlap.elementOrder.slice(-4).some((id) => overlap.elements[id].rect.x < 0));
    const media = createGraphicComposition("media", assets);
    const assetIds = media.elementOrder.filter((id) => media.elements[id].kind === "image").map((id) => media.elements[id].assetId);
    assert.ok(new Set(assetIds).size < assetIds.length);
  });

  it("creates synthetic SSR-only stress fixtures without validating them as production documents", () => {
    for (const count of STRESS_SIZES) {
      for (const variant of ["mixed", "text"]) {
        const graphic = createSyntheticStressComposition(count, variant);
        assert.equal(Object.keys(graphic.elements).length, count);
        assert.equal(graphic.elementOrder.length, count);
        assert.equal(graphic.readingOrder.length, count);
        assert.throws(() => contentGraphic.graphicContentV2Schema.parse(graphic));
      }
    }
  });

  it("computes interpolated percentiles and visible sample errors", () => {
    assert.equal(percentile([], 0.95), null);
    assert.equal(percentile([1, 2, 3, 4], 0.5), 2.5);
    assert.ok(Math.abs(percentile([1, 2, 3, 4], 0.95) - 3.85) < 1e-12);
    assert.deepEqual(summarizeSamples([1, Number.NaN, 3]), { count: 2, errors: 1, p50: 2, p95: 2.9, max: 3 });
    assert.deepEqual(summarizeSamples([]), { count: 0, errors: 0, p50: null, p95: null, max: null });
  });

  it("never activates a capacity change from benchmark evidence", () => {
    assert.equal(capacityDecision({ comparable: true, functionalAcceptance: true, stressScope: "server-ssr-only" }).decision, "maintain-32");
    const review = capacityDecision({ comparable: true, functionalAcceptance: true, stressScope: "complete-production" });
    assert.equal(review.decision, "separate-review-required");
    assert.equal(review.capacityChange, false);
  });

  it("keeps the legal object and image ceilings unchanged", () => {
    assert.equal(contentGraphic.GRAPHIC_ELEMENTS_MAX, 32);
    assert.equal(contentGraphic.GRAPHIC_IMAGES_MAX, 8);
    assert.throws(() => assertLegalComposition(createSyntheticStressComposition(64), 64));
  });
});

import { expect, test, type Browser, type Page } from "@playwright/test";
import { PrismaClient } from "@prisma/client";
import { mkdir } from "node:fs/promises";
import {
  contentDataFromGraphic,
  contentGraphic,
  currentGraphicDocument,
  parseSlideData,
} from "../../packages/shared/src/index.ts";
import { registerHost, startSession, waitForSlideSaved } from "../support/test-utils";

interface ElementSpec {
  readonly rect: contentGraphic.GraphicRect;
  readonly rotation?: number;
  readonly text?: string;
  readonly image?: boolean;
  readonly alt?: string;
}

const rect = (x: number, y: number, width = 200, height = 100): contentGraphic.GraphicRect => (
  { x, y, width, height }
);

function deckId(page: Page): string {
  const id = new URL(page.url()).pathname.split("/").pop();
  if (!id) throw new Error("Deck id missing");
  return id;
}


function makeGraphic(specs: Readonly<Record<string, ElementSpec>>): contentGraphic.GraphicContentV2 {
  let graphic = contentGraphic.createEmptyGraphicV2();
  for (const [id, spec] of Object.entries(specs)) {
    graphic = spec.image
      ? contentGraphic.insertGraphicImage(graphic, id).graphic
      : contentGraphic.insertGraphicText(graphic, id, { text: spec.text ?? `Text ${id}` }).graphic;
  }
  const ids = Object.keys(specs);
  const elements = Object.fromEntries(ids.map((id) => {
    const spec = specs[id];
    const element = graphic.elements[id];
    if (!spec || !element) throw new Error(`Missing ${id}`);
    return [id, {
      ...element,
      rect: spec.rect,
      rotation: spec.rotation ?? 0,
      ...(element.kind === "image" ? { alt: spec.alt ?? "" } : {}),
    }];
  }));
  return contentGraphic.graphicContentV2Schema.parse({
    ...graphic,
    elements,
    elementOrder: ids,
    readingOrder: [...ids].reverse(),
  });
}

async function readGraphic(prisma: PrismaClient, slideId: string): Promise<contentGraphic.GraphicContentV2> {
  const row = await prisma.slide.findUniqueOrThrow({ where: { id: slideId } });
  const data = parseSlideData(row.data);
  if (data.type !== "content") throw new Error("Content slide expected");
  const graphic = currentGraphicDocument(data.graphic);
  if (graphic?.schemaVersion !== 2) throw new Error("Version 2 graphic expected");
  return graphic;
}

async function showSlide(host: Page, slideId: string): Promise<void> {
  await host.reload();
  await expect(host.getByRole("textbox", { name: "Title", exact: true })).toBeVisible();
  const row = host.locator(`[data-slide-row='${slideId}']:visible`).first();
  if (!await row.isVisible().catch(() => false)) {
    await host.getByRole("button", { name: "Slides", exact: true }).click();
  }
  await row.click();
}

async function seedGraphic(
  host: Page,
  prisma: PrismaClient,
  graphic: contentGraphic.GraphicContentV2,
): Promise<string> {
  const id = deckId(host);
  const slide = await prisma.slide.findFirstOrThrow({ where: { deckId: id }, orderBy: { position: "asc" } });
  await prisma.slide.update({
    where: { id: slide.id },
    data: { type: "content", data: contentDataFromGraphic(graphic), version: { increment: 1 } },
  });
  await showSlide(host, slide.id);
  return slide.id;
}

async function createGraphicDeck(host: Page, prisma: PrismaClient, graphic: contentGraphic.GraphicContentV2) {
  await host.getByPlaceholder("New deck title").fill("Graphic arrangement");
  await host.getByRole("button", { name: "Create deck", exact: true }).click();
  await expect(host).toHaveURL(/\/presentations\/[^/]+$/);
  await expect(host.getByRole("textbox", { name: "Title", exact: true })).toBeVisible();
  const addSlide = host.getByRole("button", { name: "Add slide", exact: true });
  if (await addSlide.count() === 0) await host.getByRole("button", { name: "Slides", exact: true }).click();
  await addSlide.click();
  const dialog = host.getByRole("dialog").filter({ has: host.locator("button[data-slide-type='content']") });
  await dialog.locator("button[data-slide-type='content']").click();
  await expect(dialog).toHaveCount(0);
  return seedGraphic(host, prisma, graphic);
}

async function selectObject(host: Page, id: string, mobile = false): Promise<void> {
  const object = host.locator(`[data-gesture-id='${id}']:visible`);
  if (mobile) await object.tap();
  else await object.click();
  if (mobile) await host.locator("[data-graphic-properties]:visible").tap();
}

async function selectMany(host: Page, ids: readonly string[], dispatch = false): Promise<void> {
  const first = host.locator(`[data-gesture-id='${ids[0]}']`);
  if (dispatch) await first.dispatchEvent("click");
  else await first.click();
  for (const id of ids.slice(1)) {
    const object = host.locator(`[data-gesture-id='${id}']`);
    if (dispatch) await object.dispatchEvent("click", { shiftKey: true });
    else await object.click({ modifiers: ["Shift"] });
  }
  await expect(host.locator("[data-graphic-selected-count]:visible")).toHaveText(`Selected objects: ${ids.length}`);
}

async function importSelectedImage(host: Page, path: string): Promise<{ assetId: string; mime: string }> {
  const imported = host.waitForResponse((response) =>
    new URL(response.url()).pathname === "/api/media" && response.request().method() === "POST",
  );
  const saved = waitForSlideSaved(host);
  await host.locator("[data-import-image]:visible").click();
  await host.locator("[data-image-file-input]").setInputFiles(path);
  const response = await imported;
  expect(response.status()).toBe(201);
  const descriptor = await response.json() as { assetId: string; mime: string };
  await saved;
  await expect(host.locator("[data-media-picker]")).toHaveCount(0);
  return descriptor;
}

async function planPoint(host: Page, x: number, y: number) {
  const plan = await host.locator("[data-graphic-viewport='true']:visible").first().boundingBox();
  if (!plan) throw new Error("Graphic plan missing");
  return {
    x: plan.x + x * plan.width / 1600,
    y: plan.y + y * plan.height / 900,
    scaleX: plan.width / 1600,
    scaleY: plan.height / 900,
  };
}

async function arrange(host: Page, selector: string): Promise<void> {
  const saved = waitForSlideSaved(host);
  await host.locator(selector).click();
  await saved;
}

async function expectElementCenter(host: Page, id: string, x: number, y: number): Promise<void> {
  const expected = await planPoint(host, x, y);
  const box = await host.locator(`[data-element-id='${id}']:visible`).first().boundingBox();
  if (!box) throw new Error(`Rendered element ${id} missing`);
  expect(Math.abs(box.x + box.width / 2 - expected.x)).toBeLessThan(0.75);
  expect(Math.abs(box.y + box.height / 2 - expected.y)).toBeLessThan(0.75);
}

async function expectGuide(host: Page, axis: "x" | "y", target: string, position: number): Promise<void> {
  const guide = host.locator(`[data-movement-guide='${axis}']:visible`);
  await expect(guide).toHaveCount(1);
  await expect(guide).toHaveAttribute("data-guide-target", target);
  expect(Number(await guide.getAttribute("data-guide-position"))).toBeCloseTo(position, 6);
  await expect(guide).toHaveCSS("pointer-events", "none");
}

async function capture(host: Page, name: string): Promise<void> {
  const directory = "test-results/content-graphic-arrangement";
  await mkdir(directory, { recursive: true });
  await host.evaluate(() => document.fonts.ready.then(() => undefined));
  await host.screenshot({ path: `${directory}/${name}.png`, animations: "disabled" });
}

async function scenario(
  browser: Browser,
  name: string,
  options: Parameters<Browser["newContext"]>[0],
  run: (host: Page, prisma: PrismaClient) => Promise<void>,
): Promise<void> {
  const host = await registerHost(browser, name, options);
  const prisma = new PrismaClient();
  try {
    await run(host, prisma);
  } finally {
    await prisma.$disconnect();
    await host.context().close();
  }
}

const desktop = { viewport: { width: 1500, height: 900 }, reducedMotion: "reduce" } as const;

test("six alignments use oriented slide bounds at 45 degrees with one-step history", async ({ browser }) => {
  test.setTimeout(240_000);
  await scenario(browser, "graphic-arrangement-alignment", desktop, async (host, prisma) => {
    // Exhaustive alignment math at 0, 45, and 90 degrees is unit-tested in
    // packages/shared/src/content-graphic/arrangement.test.ts. This browser
    // test uses 45 degrees as the representative oriented case and verifies
    // UI wiring, persistence, property preservation, and undo/redo.
    const commands = [
      ["left", 0], ["center-x", 800], ["right", 1600],
      ["top", 0], ["center-y", 450], ["bottom", 900],
    ] as const;
    let slideId = "";
    for (const rotation of [45]) {
      const initial = makeGraphic({ a: { rect: rect(100, 100), rotation, text: `Rotate ${rotation}` } });
      if (!slideId) slideId = await createGraphicDeck(host, prisma, initial);
      else slideId = await seedGraphic(host, prisma, initial);
      await selectObject(host, "a");
      await expect(host.locator("[data-graphic-arrangement-target]:visible")).toHaveValue("slide");
      for (const [command, target] of commands) {
        const before = await readGraphic(prisma, slideId);
        const beforeElement = before.elements.a;
        if (!beforeElement) throw new Error("Alignment element missing");
        await arrange(host, `[data-graphic-align='${command}']`);
        const after = await readGraphic(prisma, slideId);
        const afterElement = after.elements.a;
        if (!afterElement) throw new Error("Aligned element missing");
        const bounds = contentGraphic.graphicRotatedBounds(afterElement.rect, rotation);
        const actual = command === "left" ? bounds.x
          : command === "center-x" ? bounds.x + bounds.width / 2
            : command === "right" ? bounds.x + bounds.width
              : command === "top" ? bounds.y
                : command === "center-y" ? bounds.y + bounds.height / 2
                  : bounds.y + bounds.height;
        expect(actual).toBeCloseTo(target, 5);
        expect(afterElement).toEqual({ ...beforeElement, rect: afterElement.rect });
        expect(afterElement.rect.width).toBe(beforeElement.rect.width);
        expect(afterElement.rect.height).toBe(beforeElement.rect.height);
        if (["left", "center-x", "right"].includes(command)) {
          expect(afterElement.rect.y).toBe(beforeElement.rect.y);
        } else {
          expect(afterElement.rect.x).toBe(beforeElement.rect.x);
        }
        expect(after.elementOrder).toEqual(before.elementOrder);
        expect(after.readingOrder).toEqual(before.readingOrder);
      }
    }
    await host.locator("[data-graphic-arrangement-target]:visible").selectOption("selection");
    const beforeNoop = await readGraphic(prisma, slideId);
    const writes: string[] = [];
    host.on("request", (request) => {
      if (request.url().includes("decks.updateSlide")) writes.push(request.url());
    });
    await host.locator("[data-graphic-align='left']").click();
    await host.waitForTimeout(300);
    expect(writes).toHaveLength(0);
    expect(await readGraphic(prisma, slideId)).toEqual(beforeNoop);
    await host.locator("[data-graphic-arrangement-target]:visible").selectOption("slide");
    await arrange(host, "[data-graphic-align='left']");
    const aligned = await readGraphic(prisma, slideId);
    expect(writes).toHaveLength(1);
    let saved = waitForSlideSaved(host);
    await host.keyboard.press("Control+z");
    await saved;
    expect(await readGraphic(prisma, slideId)).toEqual(beforeNoop);
    saved = waitForSlideSaved(host);
    await host.keyboard.press("Control+Shift+z");
    await saved;
    expect(await readGraphic(prisma, slideId)).toEqual(aligned);
    expect(writes).toHaveLength(3);
    await capture(host, "editor-alignment-45");
  });
});

test("collective alignment freezes its reference and preserves a real image and its media relation", async ({ browser }) => {
  test.setTimeout(180_000);
  await scenario(browser, "graphic-arrangement-collective", desktop, async (host, prisma) => {
    const initial = makeGraphic({
      a: { rect: rect(100, 100), rotation: 45, text: "Inclined" },
      b: { rect: rect(500, 300, 160, 240), rotation: 90, image: true, alt: "Real cover" },
      c: { rect: rect(900, 500, 300, 120), text: "Plain" },
    });
    const slideId = await createGraphicDeck(host, prisma, initial);
    await selectObject(host, "b");
    const asset = await importSelectedImage(
      host,
      "e2e/visual/visual.spec.ts-snapshots/login-phone-chromium-linux.png",
    );
    const altSaved = waitForSlideSaved(host);
    await host.locator("[data-image-alt]:visible").fill("Real cover");
    await altSaved;
    const before = await readGraphic(prisma, slideId);
    const beforeImage = before.elements.b;
    if (beforeImage?.kind !== "image") throw new Error("Imported image missing");
    expect(beforeImage.assetId).toBe(asset.assetId);
    const relationsBefore = await prisma.slideMediaReference.findMany({
      where: { slideId },
      orderBy: { elementId: "asc" },
    });
    await selectMany(host, ["a", "b", "c"]);
    await expect(host.locator("[data-graphic-arrangement-target]:visible")).toHaveValue("selection");
    const expectedLeft = Math.min(...["a", "b", "c"].map((id) => {
      const element = before.elements[id];
      if (!element) throw new Error(`Missing ${id}`);
      return contentGraphic.graphicRotatedBounds(element.rect, element.rotation).x;
    }));
    const writes: string[] = [];
    host.on("request", (request) => {
      if (request.url().includes("decks.updateSlide")) writes.push(request.url());
    });
    await arrange(host, "[data-graphic-align='left']");
    const aligned = await readGraphic(prisma, slideId);
    for (const id of ["a", "b", "c"]) {
      const element = aligned.elements[id];
      const original = before.elements[id];
      if (!element || !original) throw new Error(`Missing ${id}`);
      expect(contentGraphic.graphicRotatedBounds(element.rect, element.rotation).x).toBeCloseTo(expectedLeft, 5);
      expect(element).toEqual({ ...original, rect: element.rect });
      expect(element.rect.y).toBe(original.rect.y);
    }
    expect(aligned.elementOrder).toEqual(before.elementOrder);
    expect(aligned.readingOrder).toEqual(before.readingOrder);
    const alignedImage = aligned.elements.b;
    if (alignedImage?.kind !== "image") throw new Error("Aligned image missing");
    expect(alignedImage.assetId).toBe(asset.assetId);
    expect(alignedImage.alt).toBe("Real cover");
    expect(writes).toHaveLength(1);
    await expect(host.locator("[data-element-id='b']:visible").first().locator("img")).toHaveAttribute("data-media-mime", "image/png");
    let saved = waitForSlideSaved(host);
    await host.keyboard.press("Control+z");
    await saved;
    expect(await readGraphic(prisma, slideId)).toEqual(before);
    saved = waitForSlideSaved(host);
    await host.keyboard.press("Control+Shift+z");
    await saved;
    expect(await readGraphic(prisma, slideId)).toEqual(aligned);
    expect(writes).toHaveLength(3);
    const relationsAfter = await prisma.slideMediaReference.findMany({
      where: { slideId },
      orderBy: { elementId: "asc" },
    });
    expect(relationsAfter.map((row) => ({ elementId: row.elementId, mediaId: row.mediaId }))).toEqual(
      relationsBefore.map((row) => ({ elementId: row.elementId, mediaId: row.mediaId })),
    );
  });
});

test("horizontal and vertical distribution match exact selection and slide examples without no-op history", async ({ browser }) => {
  test.setTimeout(240_000);
  await scenario(browser, "graphic-arrangement-distribution", desktop, async (host, prisma) => {
    const horizontal = makeGraphic({
      a: { rect: rect(100, 100, 100, 50) },
      b: { rect: rect(500, 100, 200, 50) },
      c: { rect: rect(800, 100, 300, 50) },
    });
    const slideId = await createGraphicDeck(host, prisma, horizontal);
    await selectMany(host, ["c", "a", "b"]);
    await arrange(host, "[data-graphic-distribute='x']");
    const selection = await readGraphic(prisma, slideId);
    expect(selection.elements.a?.rect.x).toBeCloseTo(100, 6);
    expect(selection.elements.b?.rect.x).toBeCloseTo(400, 6);
    expect(selection.elements.c?.rect.x).toBeCloseTo(800, 6);
    const writes: string[] = [];
    host.on("request", (request) => {
      if (request.url().includes("decks.updateSlide")) writes.push(request.url());
    });
    await host.locator("[data-graphic-distribute='x']").click();
    await host.waitForTimeout(300);
    expect(writes).toHaveLength(0);
    expect(await readGraphic(prisma, slideId)).toEqual(selection);
    let saved = waitForSlideSaved(host);
    await host.keyboard.press("Control+z");
    await saved;
    expect(await readGraphic(prisma, slideId)).toEqual(horizontal);
    saved = waitForSlideSaved(host);
    await host.keyboard.press("Control+Shift+z");
    await saved;
    expect(await readGraphic(prisma, slideId)).toEqual(selection);
    expect(writes).toHaveLength(2);
    await host.locator("[data-graphic-arrangement-target]:visible").selectOption("slide");
    await arrange(host, "[data-graphic-distribute='x']");
    const slide = await readGraphic(prisma, slideId);
    expect(slide.elements.a?.rect.x).toBeCloseTo(0, 6);
    expect(slide.elements.b?.rect.x).toBeCloseTo(600, 6);
    expect(slide.elements.c?.rect.x).toBeCloseTo(1300, 6);

    const vertical = makeGraphic({
      a: { rect: rect(100, 100, 50, 100) },
      b: { rect: rect(100, 500, 50, 200) },
      c: { rect: rect(100, 800, 50, 300) },
    });
    await seedGraphic(host, prisma, vertical);
    await selectMany(host, ["a", "b", "c"], true);
    await host.locator("[data-graphic-arrangement-target]:visible").selectOption("selection");
    await arrange(host, "[data-graphic-distribute='y']");
    const verticalSelection = await readGraphic(prisma, slideId);
    expect(verticalSelection.elements.a?.rect.y).toBeCloseTo(100, 6);
    expect(verticalSelection.elements.b?.rect.y).toBeCloseTo(400, 6);
    expect(verticalSelection.elements.c?.rect.y).toBeCloseTo(800, 6);
    await host.locator("[data-graphic-arrangement-target]:visible").selectOption("slide");
    await arrange(host, "[data-graphic-distribute='y']");
    const verticalSlide = await readGraphic(prisma, slideId);
    expect(verticalSlide.elements.a?.rect.y).toBeCloseTo(0, 6);
    expect(verticalSlide.elements.b?.rect.y).toBeCloseTo(250, 6);
    expect(verticalSlide.elements.c?.rect.y).toBeCloseTo(600, 6);
    expect(verticalSlide.elementOrder).toEqual(vertical.elementOrder);
    expect(verticalSlide.readingOrder).toEqual(vertical.readingOrder);
  });
});

test("invalid distribution and technical bounds are explained and atomic while off-plan alignment remains allowed", async ({ browser }) => {
  test.setTimeout(240_000);
  await scenario(browser, "graphic-arrangement-refusals", desktop, async (host, prisma) => {
    const pair = makeGraphic({ a: { rect: rect(0, 0, 100) }, b: { rect: rect(200, 0, 100) } });
    const slideId = await createGraphicDeck(host, prisma, pair);
    await selectMany(host, ["a", "b"]);
    await expect(host.locator("[data-graphic-distribute='x']")).toBeDisabled();
    await expect(host.locator("[data-graphic-distribution-error='x']")).toHaveText("Distribution requires at least three objects.");

    const wide = makeGraphic({
      a: { rect: rect(0, 100, 700) },
      b: { rect: rect(450, 300, 700) },
      c: { rect: rect(900, 500, 700) },
    });
    await seedGraphic(host, prisma, wide);
    await selectMany(host, ["a", "b", "c"]);
    await host.locator("[data-graphic-arrangement-target]:visible").selectOption("slide");
    await expect(host.locator("[data-graphic-distribute='x']")).toBeDisabled();
    await expect(host.locator("[data-graphic-distribution-error='x']")).toHaveText("There is not enough space for non-overlapping distribution.");

    const nested = makeGraphic({
      outer: { rect: rect(0, 0, 500) },
      middle: { rect: rect(200, 150, 50) },
      inner: { rect: rect(100, 300, 100) },
    });
    await seedGraphic(host, prisma, nested);
    await selectMany(host, ["outer", "middle", "inner"]);
    await host.locator("[data-graphic-arrangement-target]:visible").selectOption("selection");
    await expect(host.locator("[data-graphic-distribute='x']")).toBeDisabled();
    await expect(host.locator("[data-graphic-distribution-error='x']")).toHaveText("The outer objects are nested; distribution is unavailable.");

    const limit = contentGraphic.GRAPHIC_COORDINATE_LIMIT;
    const extreme = makeGraphic({
      high: { rect: rect(limit - 100, 0, 1000) },
      low: { rect: rect(-limit, 200, 200) },
    });
    await seedGraphic(host, prisma, extreme);
    await selectMany(host, ["high", "low"], true);
    const before = await readGraphic(prisma, slideId);
    const writes: string[] = [];
    host.on("request", (request) => {
      if (request.url().includes("decks.updateSlide")) writes.push(request.url());
    });
    await host.locator("[data-graphic-align='right']").click();
    await expect(host.locator("[data-graphic-arrange-error]")).toHaveText("This command would exceed the technical bounds; no object was changed.");
    await host.waitForTimeout(300);
    expect(writes).toHaveLength(0);
    expect(await readGraphic(prisma, slideId)).toEqual(before);

    const offPlan = makeGraphic({ off: { rect: rect(-100, -50) } });
    await seedGraphic(host, prisma, offPlan);
    await host.locator("[data-gesture-id='off']").dispatchEvent("click");
    await host.locator("[data-graphic-arrangement-target]:visible").selectOption("slide");
    await arrange(host, "[data-graphic-align='left']");
    const allowed = await readGraphic(prisma, slideId);
    expect(allowed.elements.off?.rect.x).toBeCloseTo(0, 6);
    expect(allowed.elements.off?.rect.y).toBe(-50);
    expect(writes).toHaveLength(1);
  });
});

test("pointer guides attach, hold, release, suspend with Alt, cancel cleanly, and commit once", async ({ browser }) => {
  test.setTimeout(300_000);
  await scenario(browser, "graphic-arrangement-guides", desktop, async (host, prisma) => {
    const initial = makeGraphic({
      a: { rect: rect(100, 100), text: "Moving" },
      b: { rect: rect(1200, 700), text: "Target" },
    });
    const slideId = await createGraphicDeck(host, prisma, initial);
    await host.getByRole("button", { name: "Add slide", exact: true }).click();
    const added = host.waitForResponse((response) => response.url().includes("decks.addSlide") && response.ok());
    await host.getByRole("dialog").locator("button[data-slide-type='content']").click();
    await added;
    const otherSlide = await prisma.slide.findFirstOrThrow({ where: { deckId: deckId(host), id: { not: slideId } } });
    await showSlide(host, slideId);
    await selectObject(host, "a");
    const writes: string[] = [];
    host.on("request", (request) => {
      if (request.url().includes("decks.updateSlide")) writes.push(request.url());
    });
    let scale = await planPoint(host, 0, 0);
    let start = await planPoint(host, 200, 150);
    let current = await planPoint(host, 800 + 4 / scale.scaleX, 450);
    await host.mouse.move(start.x, start.y);
    await host.mouse.down();
    await host.mouse.move(current.x, current.y, { steps: 5 });
    await expectGuide(host, "x", "plan:x:center", 800);
    await expectGuide(host, "y", "plan:y:center", 450);
    await expectElementCenter(host, "a", 800, 450);
    await capture(host, "editor-movement-guides");
    expect(writes).toHaveLength(0);
    await host.keyboard.press("Escape");
    await expect(host.locator("[data-movement-guide]")).toHaveCount(0);
    await host.mouse.up();
    await host.waitForTimeout(300);
    expect(writes).toHaveLength(0);
    expect(await readGraphic(prisma, slideId)).toEqual(initial);

    scale = await planPoint(host, 0, 0);
    start = await planPoint(host, 200, 150);
    current = await planPoint(host, 800 + 4 / scale.scaleX, 450);
    await host.mouse.move(start.x, start.y);
    await host.mouse.down();
    await host.mouse.move(current.x, current.y, { steps: 5 });
    await expectGuide(host, "x", "plan:x:center", 800);
    await host.locator(`[data-slide-row='${otherSlide.id}']`).dispatchEvent("click");
    await expect(host.locator("[data-movement-guide]")).toHaveCount(0);
    await host.mouse.up();
    await host.waitForTimeout(300);
    expect(writes).toHaveLength(0);
    await showSlide(host, slideId);
    await selectObject(host, "a");

    scale = await planPoint(host, 0, 0);
    start = await planPoint(host, 200, 150);
    current = await planPoint(host, 800 + 4 / scale.scaleX, 450);
    await host.mouse.move(start.x, start.y);
    await host.mouse.down();
    await host.mouse.move(current.x, current.y, { steps: 5 });
    await expectGuide(host, "x", "plan:x:center", 800);
    await expectElementCenter(host, "a", 800, 450);
    await host.keyboard.down("Alt");
    await expect(host.locator("[data-movement-guide]")).toHaveCount(0);
    await expectElementCenter(host, "a", 800 + 4 / scale.scaleX, 450);
    await host.keyboard.up("Alt");
    await expectGuide(host, "x", "plan:x:center", 800);
    await expectElementCenter(host, "a", 800, 450);
    for (let round = 0; round < 8; round += 1) {
      for (const distance of [6, 7.9, 8.1, 4]) {
        current = await planPoint(host, 800 + distance / scale.scaleX, 450);
        await host.mouse.move(current.x, current.y);
        const held = distance <= 8;
        await expect(host.locator("[data-movement-guide='x']")).toHaveCount(held ? 1 : 0);
        await expectGuide(host, "y", "plan:y:center", 450);
        await expectElementCenter(host, "a", held ? 800 : 800 + distance / scale.scaleX, 450);
        expect(writes).toHaveLength(0);
      }
    }
    const saved = waitForSlideSaved(host);
    await host.mouse.up();
    await saved;
    await expect(host.locator("[data-movement-guide]")).toHaveCount(0);
    expect(writes).toHaveLength(1);
    const moved = await readGraphic(prisma, slideId);
    expect(moved.elements.a?.rect.x).toBeCloseTo(700, 5);
    expect(moved.elements.a?.rect.y).toBeCloseTo(400, 5);
    expect(moved.elements.b).toEqual(initial.elements.b);
    let replayed = waitForSlideSaved(host);
    await host.keyboard.press("Control+z");
    await replayed;
    expect(await readGraphic(prisma, slideId)).toEqual(initial);
    replayed = waitForSlideSaved(host);
    await host.keyboard.press("Control+Shift+z");
    await replayed;
    expect(await readGraphic(prisma, slideId)).toEqual(moved);
    expect(writes).toHaveLength(3);
  });
});

for (const [width, density] of [[1100, 1], [1500, 2], [1900, 1]] as const) {
  test(`guide thresholds use CSS pixels at viewport ${width} and density ${density}`, async ({ browser }) => {
    test.setTimeout(180_000);
    await scenario(browser, `graphic-arrangement-density-${density}`, {
      viewport: { width, height: 900 },
      deviceScaleFactor: density,
      reducedMotion: "reduce",
    }, async (host, prisma) => {
      const initial = makeGraphic({
        a: { rect: rect(100, 100), text: "Density" },
        b: { rect: rect(1200, 700), text: "Target" },
      });
      const slideId = await createGraphicDeck(host, prisma, initial);
      await selectObject(host, "a");
      const scale = await planPoint(host, 0, 0);
      const start = await planPoint(host, 200, 150);
      const rawX = 800 + 4 / scale.scaleX;
      const rawY = 450 + 3 / scale.scaleY;
      const current = await planPoint(host, rawX, rawY);
      const writes: string[] = [];
      host.on("request", (request) => {
        if (request.url().includes("decks.updateSlide")) writes.push(request.url());
      });
      await host.mouse.move(start.x, start.y);
      await host.mouse.down();
      await host.mouse.move(current.x, current.y, { steps: 5 });
      await expectGuide(host, "x", "plan:x:center", 800);
      await expectGuide(host, "y", "plan:y:center", 450);
      await expectElementCenter(host, "a", 800, 450);
      expect(writes).toHaveLength(0);
      const saved = waitForSlideSaved(host);
      await host.mouse.up();
      await saved;
      const moved = await readGraphic(prisma, slideId);
      const element = moved.elements.a;
      if (!element) throw new Error("Density element missing");
      expect(element.rect.x + element.rect.width / 2).toBeCloseTo(800, 5);
      expect(element.rect.y + element.rect.height / 2).toBeCloseTo(450, 5);
      expect(writes).toHaveLength(1);
    });
  });
}

test("numeric fields, arrows, resize, and rotation never display movement guides", async ({ browser }) => {
  test.setTimeout(240_000);
  await scenario(browser, "graphic-arrangement-exclusions", desktop, async (host, prisma) => {
    const initial = makeGraphic({
      a: { rect: rect(700, 400), rotation: 0, text: "No snap" },
      b: { rect: rect(1200, 700), text: "Target" },
    });
    const slideId = await createGraphicDeck(host, prisma, initial);
    await selectObject(host, "a");
    const writes: string[] = [];
    host.on("request", (request) => {
      if (request.url().includes("decks.updateSlide")) writes.push(request.url());
    });
    let saved = waitForSlideSaved(host);
    await host.locator("[data-graphic-number-field='a.x']:visible").fill("710");
    await saved;
    await expect(host.locator("[data-movement-guide]")).toHaveCount(0);
    const object = host.locator("[data-gesture-id='a']:visible");
    await object.focus();
    saved = waitForSlideSaved(host);
    await host.keyboard.press("ArrowRight");
    await saved;
    await expect(host.locator("[data-movement-guide]")).toHaveCount(0);
    expect(writes).toHaveLength(2);

    const resize = await host.locator("[data-resize-handle='e']:visible").boundingBox();
    if (!resize) throw new Error("Resize handle missing");
    const resizeStart = { x: resize.x + resize.width / 2, y: resize.y + resize.height / 2 };
    saved = waitForSlideSaved(host);
    await host.mouse.move(resizeStart.x, resizeStart.y);
    await host.mouse.down();
    await host.mouse.move(resizeStart.x + 30, resizeStart.y + 10, { steps: 5 });
    await expect(host.locator("[data-movement-guide]")).toHaveCount(0);
    expect(writes).toHaveLength(2);
    await host.mouse.up();
    await saved;
    expect(writes).toHaveLength(3);

    const current = await readGraphic(prisma, slideId);
    const currentRect = current.elements.a?.rect ?? rect(700, 400);
    const rotation = await host.locator("[data-rotation-handle='a']:visible").boundingBox();
    if (!rotation) throw new Error("Rotation handle missing");
    const rotationStart = { x: rotation.x + rotation.width / 2, y: rotation.y + rotation.height / 2 };
    const center = await planPoint(host, currentRect.x + currentRect.width / 2, currentRect.y + currentRect.height / 2);
    saved = waitForSlideSaved(host);
    await host.mouse.move(rotationStart.x, rotationStart.y);
    await host.mouse.down();
    await host.mouse.move(center.x + (rotationStart.x - center.x) * 0.8, center.y + (rotationStart.y - center.y) + 30, { steps: 5 });
    await expect(host.locator("[data-movement-guide]")).toHaveCount(0);
    expect(writes).toHaveLength(3);
    await host.mouse.up();
    await saved;
    expect(writes).toHaveLength(4);
    await expect(host.locator("[data-movement-guide]")).toHaveCount(0);
  });
});

test("the accessible magnetism switch suspends snapping without writing the document", async ({ browser }) => {
  test.setTimeout(180_000);
  await scenario(browser, "graphic-arrangement-toggle", desktop, async (host, prisma) => {
    const initial = makeGraphic({ a: { rect: rect(100, 100), text: "Toggle" } });
    const slideId = await createGraphicDeck(host, prisma, initial);
    await selectObject(host, "a");
    const toggle = host.locator("[data-graphic-magnetism-toggle]:visible");
    await expect(toggle).toHaveAttribute("aria-pressed", "true");
    const writes: string[] = [];
    host.on("request", (request) => {
      if (request.url().includes("decks.updateSlide")) writes.push(request.url());
    });
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-pressed", "false");
    expect(writes).toHaveLength(0);
    expect(await readGraphic(prisma, slideId)).toEqual(initial);
    const scale = await planPoint(host, 0, 0);
    const start = await planPoint(host, 200, 150);
    const rawX = 800 + 4 / scale.scaleX;
    const current = await planPoint(host, rawX, 450);
    await host.mouse.move(start.x, start.y);
    await host.mouse.down();
    await host.mouse.move(current.x, current.y, { steps: 5 });
    await expect(host.locator("[data-movement-guide]")).toHaveCount(0);
    await expectElementCenter(host, "a", rawX, 450);
    const saved = waitForSlideSaved(host);
    await host.mouse.up();
    await saved;
    const moved = await readGraphic(prisma, slideId);
    expect(moved.elements.a?.rect.x).toBeCloseTo(rawX - 100, 5);
    expect(writes).toHaveLength(1);
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-pressed", "true");
    expect(writes).toHaveLength(1);
  });
});

test("active movement guides stay out of thumbnails and the projector", async ({ browser }) => {
  test.setTimeout(180_000);
  await scenario(browser, "graphic-arrangement-surfaces", desktop, async (host, prisma) => {
    const initial = makeGraphic({ a: { rect: rect(100, 100), text: "Editor only" } });
    const slideId = await createGraphicDeck(host, prisma, initial);
    const editor = await host.context().newPage();
    await editor.goto(host.url());
    await expect(editor.getByRole("textbox", { name: "Title", exact: true })).toBeVisible();
    const pin = await startSession(host);
    await host.getByRole("button", { name: "Start", exact: true }).click();
    const projectorContext = await browser.newContext(desktop);
    try {
      const projector = await projectorContext.newPage();
      await projector.goto(`/s/${pin}`);
      await expect(projector.locator("[data-element-id='a']")).toBeVisible();
      await selectObject(editor, "a");
      const scale = await planPoint(editor, 0, 0);
      const start = await planPoint(editor, 200, 150);
      const current = await planPoint(editor, 800 + 4 / scale.scaleX, 450);
      const writes: string[] = [];
      editor.on("request", (request) => {
        if (request.url().includes("decks.updateSlide")) writes.push(request.url());
      });
      await editor.mouse.move(start.x, start.y);
      await editor.mouse.down();
      await editor.mouse.move(current.x, current.y, { steps: 5 });
      await expectGuide(editor, "x", "plan:x:center", 800);
      await expectGuide(editor, "y", "plan:y:center", 450);
      await expect(editor.locator("[data-slide-row] [data-movement-guide]")).toHaveCount(0);
      await expect(projector.locator("[data-movement-guide]")).toHaveCount(0);
      await expect(projector.locator("[data-graphic-editor-overlay]")).toHaveCount(0);
      await expect(projector.locator("[data-graphic-arrangement]")).toHaveCount(0);
      expect(writes).toHaveLength(0);
      await editor.keyboard.press("Escape");
      await editor.mouse.up();
      await editor.waitForTimeout(300);
      expect(writes).toHaveLength(0);
      expect(await readGraphic(prisma, slideId)).toEqual(initial);
    } finally {
      await projectorContext.close();
    }
  });
});

test("mobile touch supports arrangement, the magnetism switch, and collective guide snapping", async ({ browser }) => {
  test.setTimeout(300_000);
  await scenario(browser, "graphic-arrangement-mobile", {
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    hasTouch: true,
    isMobile: true,
    reducedMotion: "reduce",
  }, async (host, prisma) => {
    const initial = makeGraphic({
      a: { rect: rect(100, 100, 100, 100) },
      b: { rect: rect(500, 300, 200, 100) },
      c: { rect: rect(800, 500, 300, 100) },
    });
    const slideId = await createGraphicDeck(host, prisma, initial);
    await selectObject(host, "a", true);
    await host.locator("[data-graphic-multiselect-toggle]:visible").tap();
    await host.locator("[data-graphic-selection-checkbox='b']:visible").tap();
    await host.locator("[data-graphic-selection-checkbox='c']:visible").tap();
    await expect(host.locator("[data-graphic-selected-count]:visible")).toHaveText("Selected objects: 3");
    await expect(host.locator("[data-graphic-arrangement-target]:visible")).toHaveValue("selection");
    let saved = waitForSlideSaved(host);
    await host.locator("[data-graphic-distribute='x']:visible").tap();
    await saved;
    let current = await readGraphic(prisma, slideId);
    expect(current.elements.a?.rect.x).toBeCloseTo(100, 5);
    expect(current.elements.b?.rect.x).toBeCloseTo(400, 5);
    expect(current.elements.c?.rect.x).toBeCloseTo(800, 5);
    saved = waitForSlideSaved(host);
    await host.locator("[data-graphic-align='top']:visible").tap();
    await saved;
    current = await readGraphic(prisma, slideId);
    for (const id of ["a", "b", "c"]) expect(current.elements[id]?.rect.y).toBeCloseTo(100, 5);
    const toggle = host.locator("[data-graphic-magnetism-toggle]:visible");
    await expect(toggle).toHaveAttribute("aria-pressed", "true");
    await toggle.tap();
    await expect(toggle).toHaveAttribute("aria-pressed", "false");
    await toggle.tap();
    await expect(toggle).toHaveAttribute("aria-pressed", "true");
    await host.locator("[data-mobile-view='preview']:visible").tap();
    await expect(host.locator("[data-graphic-viewport='true']:visible")).toBeVisible();

    const writes: string[] = [];
    host.on("request", (request) => {
      if (request.url().includes("decks.updateSlide")) writes.push(request.url());
    });
    const before = await readGraphic(prisma, slideId);
    const bounds = ["a", "b", "c"].map((id) => {
      const element = before.elements[id];
      if (!element) throw new Error(`Missing ${id}`);
      return contentGraphic.graphicRotatedBounds(element.rect, element.rotation);
    });
    const left = Math.min(...bounds.map((entry) => entry.x));
    const right = Math.max(...bounds.map((entry) => entry.x + entry.width));
    const top = Math.min(...bounds.map((entry) => entry.y));
    const bottom = Math.max(...bounds.map((entry) => entry.y + entry.height));
    const collectionCenter = { x: (left + right) / 2, y: (top + bottom) / 2 };
    const alpha = before.elements.a;
    if (!alpha) throw new Error("Mobile moving object missing");
    const start = await planPoint(host, alpha.rect.x + alpha.rect.width / 2, alpha.rect.y + alpha.rect.height / 2);
    const scale = await planPoint(host, 0, 0);
    const rawCenter = { x: 800 + 4 / scale.scaleX, y: 450 + 3 / scale.scaleY };
    const end = {
      x: start.x + (rawCenter.x - collectionCenter.x) * scale.scaleX,
      y: start.y + (rawCenter.y - collectionCenter.y) * scale.scaleY,
    };
    const cdp = await host.context().newCDPSession(host);
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: start.x, y: start.y }] });
    await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: end.x, y: end.y }] });
    await expectGuide(host, "x", "plan:x:center", 800);
    await expectGuide(host, "y", "plan:y:center", 450);
    expect(writes).toHaveLength(0);
    await capture(host, "mobile-collective-guides");
    saved = waitForSlideSaved(host);
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await saved;
    await expect(host.locator("[data-movement-guide]")).toHaveCount(0);
    expect(writes).toHaveLength(1);
    const moved = await readGraphic(prisma, slideId);
    const movedBounds = ["a", "b", "c"].map((id) => {
      const element = moved.elements[id];
      if (!element) throw new Error(`Missing moved ${id}`);
      return contentGraphic.graphicRotatedBounds(element.rect, element.rotation);
    });
    const movedLeft = Math.min(...movedBounds.map((entry) => entry.x));
    const movedRight = Math.max(...movedBounds.map((entry) => entry.x + entry.width));
    const movedTop = Math.min(...movedBounds.map((entry) => entry.y));
    const movedBottom = Math.max(...movedBounds.map((entry) => entry.y + entry.height));
    expect((movedLeft + movedRight) / 2).toBeCloseTo(800, 4);
    expect((movedTop + movedBottom) / 2).toBeCloseTo(450, 4);
    expect(moved.elementOrder).toEqual(before.elementOrder);
    expect(moved.readingOrder).toEqual(before.readingOrder);
  });
});

import { expect, test, type Page } from "@playwright/test";
import { PrismaClient } from "@prisma/client";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { animatedGif } from "../../apps/web/src/server/media/testing/gif-fixtures";
import type { GesturePoint } from "../../apps/web/src/components/content-graphic/gestures/types.ts";
import {
  contentDataFromGraphic,
  contentGraphic,
  currentGraphicDocument,
  parseSlideData,
} from "../../packages/shared/src/index.ts";
import { planPoint, registerHost, startSession, waitForSlideSaved } from "../support/test-utils";

interface ElementSpec {
  readonly rect: contentGraphic.GraphicRect;
  readonly rotation?: number;
  readonly text?: string;
  readonly rich?: boolean;
  readonly image?: boolean;
  readonly alt?: string;
  readonly fit?: "cover" | "contain";
}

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
      ...(element.kind === "text" && spec.rich ? {
        paragraphs: [{
          segments: [
            { text: "Rich ", bold: true, italic: false },
            { text: spec.text ?? "text", bold: false, italic: true },
          ],
        }],
      } : {}),
      ...(element.kind === "image" ? { alt: spec.alt ?? "", fit: spec.fit ?? element.fit } : {}),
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
  if ((host.viewportSize()?.width ?? 1500) < 900) {
    await host.getByRole("button", { name: "Slides", exact: true }).click();
  }
  await host.locator(`[data-slide-row='${slideId}']:visible`).first().click();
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
  await host.getByPlaceholder("New deck title").fill("Graphic rotation");
  await host.getByRole("button", { name: "Create deck", exact: true }).click();
  await expect(host).toHaveURL(/\/presentations\/[^/]+$/);
  await expect(host.getByRole("textbox", { name: "Title", exact: true })).toBeVisible();
  const addSlide = host.getByRole("button", { name: "Add slide", exact: true });
  if (await addSlide.count() === 0) await host.getByRole("button", { name: "Slides", exact: true }).click();
  await addSlide.click();
  const dialog = host.getByRole("dialog");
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

async function importSelectedImage(host: Page, path: string): Promise<{ assetId: string; mime: string }> {
  const imported = host.waitForResponse((response) =>
    new URL(response.url()).pathname === "/api/media" && response.request().method() === "POST",
  );
  const saved = waitForSlideSaved(host);
  await host.locator("[data-import-image]:visible").click();
  await host.locator("[data-image-file-input]").setInputFiles(path);
  await host.locator("[data-picker-confirm]").click();
  const response = await imported;
  expect(response.status()).toBe(201);
  const descriptor = await response.json() as { assetId: string; mime: string };
  await saved;
  await expect(host.locator("[data-media-picker]")).toHaveCount(0);
  return descriptor;
}

async function rotationGeometry(host: Page, id: string, rect: contentGraphic.GraphicRect) {
  const handle = await host.locator(`[data-rotation-handle='${id}']:visible`).boundingBox();
  if (!handle) throw new Error("Rotation handle missing");
  const start = { x: handle.x + handle.width / 2, y: handle.y + handle.height / 2 };
  const center = await planPoint(host, rect.x + rect.width / 2, rect.y + rect.height / 2);
  return { start, center, vector: { x: start.x - center.x, y: start.y - center.y } };
}

async function measureRotationAlignment(
  host: Page,
  id: string,
  rect: contentGraphic.GraphicRect,
  angle: number,
) {
  return host.evaluate(({ id, rect, angle }) => {
    const plan = document.querySelector("[data-slide-stage-surface] [data-graphic-viewport='true']")?.getBoundingClientRect();
    const target = document.querySelector<HTMLElement>(`[data-rotation-handle='${id}']`);
    const circle = target?.firstElementChild?.getBoundingClientRect();
    const connector = document.querySelector("[data-rotation-connector]");
    if (!plan || !target || !circle || !(connector instanceof SVGLineElement)) {
      throw new Error("Rotation alignment elements missing");
    }
    const targetRect = target.getBoundingClientRect();
    const targetCenter = { x: targetRect.x + targetRect.width / 2, y: targetRect.y + targetRect.height / 2 };
    const circleCenter = { x: circle.x + circle.width / 2, y: circle.y + circle.height / 2 };
    const center = {
      x: plan.x + (rect.x + rect.width / 2) * plan.width / 1600,
      y: plan.y + (rect.y + rect.height / 2) * plan.height / 900,
    };
    const unrotatedNorth = { x: center.x, y: plan.y + rect.y * plan.height / 900 };
    const radians = angle * Math.PI / 180;
    const cosine = Math.cos(radians);
    const sine = Math.sin(radians);
    const dx = unrotatedNorth.x - center.x;
    const dy = unrotatedNorth.y - center.y;
    const north = {
      x: center.x + dx * cosine - dy * sine,
      y: center.y + dx * sine + dy * cosine,
    };
    const normal = { x: north.x - center.x, y: north.y - center.y };
    const normalLength = Math.hypot(normal.x, normal.y);
    const start = { x: connector.x1.baseVal.value, y: connector.y1.baseVal.value };
    const end = { x: connector.x2.baseVal.value, y: connector.y2.baseVal.value };
    const perpendicular = (point: { x: number; y: number }) => Math.abs(
      (point.x - center.x) * normal.y - (point.y - center.y) * normal.x,
    ) / normalLength;
    return {
      targetCircle: Math.hypot(targetCenter.x - circleCenter.x, targetCenter.y - circleCenter.y),
      connectorTarget: Math.hypot(end.x - targetCenter.x, end.y - targetCenter.y),
      connectorNorth: Math.hypot(start.x - north.x, start.y - north.y),
      perpendicular: Math.max(perpendicular(start), perpendicular(end), perpendicular(targetCenter)),
      zeroAbscissa: angle === 0 ? Math.abs(targetCenter.x - north.x) : 0,
      center: targetCenter,
    };
  }, { id, rect, angle });
}

function rotatedPoint(center: GesturePoint, vector: GesturePoint, angle: number): GesturePoint {
  const radians = angle * Math.PI / 180;
  const cosine = Math.cos(radians);
  const sine = Math.sin(radians);
  return {
    x: center.x + vector.x * cosine - vector.y * sine,
    y: center.y + vector.x * sine + vector.y * cosine,
  };
}

async function rotationValue(host: Page): Promise<number> {
  const value = await host.locator("[data-rotation-value]:visible").getAttribute("data-rotation-value");
  if (value === null) throw new Error("Rotation value missing");
  return Number(value);
}

async function selectedIds(host: Page): Promise<string[]> {
  return host.locator("[data-gesture-id][aria-pressed='true']").evaluateAll((elements) =>
    elements.map((element) => element.getAttribute("data-gesture-id") ?? ""),
  );
}

const rect = (x: number, y: number, width = 200, height = 100): contentGraphic.GraphicRect => (
  { x, y, width, height }
);

async function capture(page: Page, name: string): Promise<void> {
  const directory = "test-results/content-graphic-rotation";
  await mkdir(directory, { recursive: true });
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  await page.screenshot({ path: `${directory}/${name}.png`, animations: "disabled" });
}

test("numeric rotation normalizes, resets, replays, and leaves collective selection without rotation controls", async ({ browser }) => {
  test.setTimeout(120_000);
  const host = await registerHost(browser, "graphic-rotation-numeric", {
    viewport: { width: 1500, height: 900 },
    reducedMotion: "reduce",
  });
  const prisma = new PrismaClient();
  try {
    const initial = makeGraphic({
      a: { rect: rect(200, 200, 400, 160), text: "Rich text" },
      b: { rect: rect(800, 200, 300, 200), image: true, alt: "Cover" },
    });
    const slideId = await createGraphicDeck(host, prisma, initial);
    await selectObject(host, "a");
    const field = host.locator("[data-graphic-number-field='a.rotation']:visible");
    await expect(field).toBeVisible();
    const reset = host.locator("[data-reset-graphic-rotation]:visible");
    await expect(reset).toBeDisabled();
    const writes: string[] = [];
    host.on("request", (request) => {
      if (request.url().includes("decks.updateSlide")) writes.push(request.url());
    });

    let saved = waitForSlideSaved(host);
    await field.fill("-1");
    await saved;
    await expect(field).toHaveValue("-1");
    expect((await readGraphic(prisma, slideId)).elements.a?.rotation).toBe(359);
    await field.evaluate((element: HTMLElement) => element.blur());
    await expect(field).toHaveValue("359");

    saved = waitForSlideSaved(host);
    await field.fill("360");
    await saved;
    expect((await readGraphic(prisma, slideId)).elements.a?.rotation).toBe(0);
    await field.fill("720");
    await host.waitForTimeout(300);
    expect(writes).toHaveLength(2);
    expect((await readGraphic(prisma, slideId)).elements.a?.rotation).toBe(0);
    await field.evaluate((element: HTMLElement) => element.blur());
    await expect(field).toHaveValue("0");

    saved = waitForSlideSaved(host);
    await field.fill("89.9");
    await saved;
    expect((await readGraphic(prisma, slideId)).elements.a?.rotation).toBe(89.9);
    await field.scrollIntoViewIfNeeded();
    await reset.scrollIntoViewIfNeeded();
    await expect(field).toBeInViewport();
    await expect(reset).toBeInViewport();
    await capture(host, "editor-rotation");
    saved = waitForSlideSaved(host);
    await reset.click();
    await saved;
    expect((await readGraphic(prisma, slideId)).elements.a?.rotation).toBe(0);
    await expect(reset).toBeDisabled();
    saved = waitForSlideSaved(host);
    await host.keyboard.press("Control+z");
    await saved;
    expect((await readGraphic(prisma, slideId)).elements.a?.rotation).toBe(89.9);
    saved = waitForSlideSaved(host);
    await host.keyboard.press("Control+Shift+z");
    await saved;
    const final = await readGraphic(prisma, slideId);
    expect(final.elements.a?.rotation).toBe(0);
    expect(final.elementOrder).toEqual(initial.elementOrder);
    expect(final.readingOrder).toEqual(initial.readingOrder);
    expect(final.elements.a?.rect).toEqual(initial.elements.a?.rect);
    expect(writes).toHaveLength(6);

    await selectObject(host, "b");
    await host.locator("[data-gesture-id='a']:visible").click({ modifiers: ["Shift"] });
    await expect(host.locator("[data-graphic-selected-count]:visible")).toHaveText("Selected objects: 2");
    await expect(host.locator("[data-rotation-handle]")).toHaveCount(0);
    await expect(host.locator("[data-graphic-number-field='a.rotation']")).toHaveCount(0);
  } finally {
    await prisma.$disconnect();
    await host.context().close();
  }
});

test("pointer rotation supports Shift, Escape, full-turn no-op, and the 359 to 1 boundary", async ({ browser }) => {
  test.setTimeout(120_000);
  const host = await registerHost(browser, "graphic-rotation-pointer", {
    viewport: { width: 1500, height: 900 },
    reducedMotion: "reduce",
  });
  const prisma = new PrismaClient();
  try {
    const initial = makeGraphic({ a: { rect: rect(500, 300, 400, 200), text: "Rotate me" } });
    const slideId = await createGraphicDeck(host, prisma, initial);
    await selectObject(host, "a");
    const writes: string[] = [];
    const moves: string[] = [];
    host.on("request", (request) => {
      if (request.url().includes("decks.updateSlide")) writes.push(request.url());
      if (request.url().includes("decks.moveSlide")) moves.push(request.url());
    });
    let geometry = await rotationGeometry(host, "a", initial.elements.a?.rect ?? rect(0, 0));
    await host.keyboard.down("Shift");
    await host.mouse.move(geometry.start.x, geometry.start.y);
    await host.mouse.down();
    let current = rotatedPoint(geometry.center, geometry.vector, 16);
    await host.mouse.move(current.x, current.y, { steps: 4 });
    expect(writes).toHaveLength(0);
    expect(await rotationValue(host)).toBeCloseTo(15, 3);
    await capture(host, "editor-pointer-shift");
    await host.keyboard.up("Shift");
    expect(await rotationValue(host)).toBeCloseTo(16, 3);
    let saved = waitForSlideSaved(host);
    await host.mouse.up();
    await saved;
    expect((await readGraphic(prisma, slideId)).elements.a?.rotation).toBeCloseTo(16, 3);
    expect(writes).toHaveLength(1);

    geometry = await rotationGeometry(host, "a", initial.elements.a?.rect ?? rect(0, 0));
    await host.mouse.move(geometry.start.x, geometry.start.y);
    await host.mouse.down();
    current = rotatedPoint(geometry.center, geometry.vector, 30);
    await host.mouse.move(current.x, current.y, { steps: 6 });
    expect(await rotationValue(host)).toBeCloseTo(46, 3);
    await host.keyboard.press("Escape");
    await expect(host.locator("[data-rotation-value]")).toHaveCount(0);
    await host.mouse.up();
    await host.waitForTimeout(300);
    expect(writes).toHaveLength(1);
    expect((await readGraphic(prisma, slideId)).elements.a?.rotation).toBeCloseTo(16, 3);

    geometry = await rotationGeometry(host, "a", initial.elements.a?.rect ?? rect(0, 0));
    await host.mouse.move(geometry.start.x, geometry.start.y);
    await host.mouse.down();
    for (let angle = 10; angle <= 360; angle += 10) {
      current = rotatedPoint(geometry.center, geometry.vector, angle);
      await host.mouse.move(current.x, current.y);
    }
    await host.mouse.up();
    await host.waitForTimeout(300);
    expect(writes).toHaveLength(1);
    expect((await readGraphic(prisma, slideId)).elements.a?.rotation).toBeCloseTo(16, 3);

    const field = host.locator("[data-graphic-number-field='a.rotation']:visible");
    saved = waitForSlideSaved(host);
    await field.fill("359");
    await saved;
    expect(writes).toHaveLength(2);
    geometry = await rotationGeometry(host, "a", initial.elements.a?.rect ?? rect(0, 0));
    await host.mouse.move(geometry.start.x, geometry.start.y);
    await host.mouse.down();
    current = rotatedPoint(geometry.center, geometry.vector, 20);
    await host.mouse.move(current.x, current.y, { steps: 4 });
    current = rotatedPoint(geometry.center, geometry.vector, 2);
    await host.mouse.move(current.x, current.y, { steps: 4 });
    saved = waitForSlideSaved(host);
    await host.mouse.up();
    await saved;
    expect((await readGraphic(prisma, slideId)).elements.a?.rotation).toBeCloseTo(1, 3);
    expect(writes).toHaveLength(3);
    expect(moves).toEqual([]);
  } finally {
    await prisma.$disconnect();
    await host.context().close();
  }
});

test("oriented resize preserves rotation and content and keeps an off-plan handle usable", async ({ browser }) => {
  test.setTimeout(120_000);
  const host = await registerHost(browser, "graphic-rotation-resize", {
    viewport: { width: 1500, height: 900 },
    reducedMotion: "reduce",
  });
  const prisma = new PrismaClient();
  try {
    const initial = makeGraphic({
      image: { rect: rect(100, 100), rotation: 90, image: true, alt: "Cover image" },
      text: { rect: rect(500, 300, 400, 200), rotation: 45, text: "Rich text" },
    });
    const slideId = await createGraphicDeck(host, prisma, initial);
    await selectObject(host, "image");
    const handle = host.locator("[data-resize-handle='e']:visible");
    const box = await handle.boundingBox();
    if (!box) throw new Error("Oriented resize handle missing");
    const expected = await planPoint(host, 200, 250);
    expect(box.x + box.width / 2).toBeCloseTo(expected.x, 0);
    expect(box.y + box.height / 2).toBeCloseTo(expected.y, 0);
    const writes: string[] = [];
    host.on("request", (request) => {
      if (request.url().includes("decks.updateSlide")) writes.push(request.url());
    });
    const start = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    const saved = waitForSlideSaved(host);
    await host.mouse.move(start.x, start.y);
    await host.mouse.down();
    await host.mouse.move(start.x, start.y + 40 * expected.scaleY, { steps: 8 });
    expect(writes).toHaveLength(0);
    await host.mouse.up();
    await saved;
    const resized = await readGraphic(prisma, slideId);
    expect(resized.elements.image?.rect.x).toBeCloseTo(80, 3);
    expect(resized.elements.image?.rect.y).toBeCloseTo(120, 3);
    expect(resized.elements.image?.rect.width).toBeCloseTo(240, 3);
    expect(resized.elements.image?.rect.height).toBeCloseTo(100, 3);
    expect(resized.elements.image?.rotation).toBe(90);
    const resizedImage = resized.elements.image;
    if (resizedImage?.kind !== "image") throw new Error("Resized image missing");
    expect(resizedImage.alt).toBe("Cover image");
    expect(resized.elements.text).toEqual(initial.elements.text);
    expect(resized.elementOrder).toEqual(initial.elementOrder);
    expect(resized.readingOrder).toEqual(initial.readingOrder);

    let replayed = waitForSlideSaved(host);
    await host.keyboard.press("Control+z");
    await replayed;
    expect(await readGraphic(prisma, slideId)).toEqual(initial);
    replayed = waitForSlideSaved(host);
    await host.keyboard.press("Control+Shift+z");
    await replayed;
    expect(await readGraphic(prisma, slideId)).toEqual(resized);

    const offPlan = makeGraphic({
      image: { rect: rect(-20, -5), rotation: 45, image: true, alt: "Off plan" },
    });
    await seedGraphic(host, prisma, offPlan);
    await selectObject(host, "image");
    const offHandle = host.locator("[data-resize-handle='w']:visible");
    await expect(offHandle).toBeVisible();
    await capture(host, "editor-off-plan-handle");
    const offBox = await offHandle.boundingBox();
    if (!offBox) throw new Error("Off-plan handle missing");
    replayed = waitForSlideSaved(host);
    await host.mouse.move(offBox.x + offBox.width / 2, offBox.y + offBox.height / 2);
    await host.mouse.down();
    await host.mouse.move(offBox.x + offBox.width / 2 + 12, offBox.y + offBox.height / 2 + 8, { steps: 5 });
    await host.mouse.up();
    await replayed;
    const moved = await readGraphic(prisma, slideId);
    expect(moved.elements.image?.rect).not.toEqual(offPlan.elements.image?.rect);
    expect(moved.elements.image?.rotation).toBe(45);
    replayed = waitForSlideSaved(host);
    await host.keyboard.press("Control+z");
    await replayed;
    expect(await readGraphic(prisma, slideId)).toEqual(offPlan);
  } finally {
    await prisma.$disconnect();
    await host.context().close();
  }
});

test("rotated hit testing rejects empty bounds corners and preserves editor thumbnail and projector rotation", async ({ browser }) => {
  test.setTimeout(120_000);
  const host = await registerHost(browser, "graphic-rotation-surfaces", {
    viewport: { width: 1500, height: 900 },
    reducedMotion: "reduce",
  });
  const prisma = new PrismaClient();
  try {
    const initial = makeGraphic({
      bottom: { rect: rect(400, 300, 400, 200), text: "Bottom" },
      top: { rect: rect(400, 300, 400, 200), rotation: 45, text: "Top" },
      image: { rect: rect(900, 300, 300, 200), rotation: 30, image: true, alt: "Cover" },
    });
    const slideId = await createGraphicDeck(host, prisma, initial);
    const topRect = initial.elements.top?.rect ?? rect(0, 0);
    const bounds = contentGraphic.graphicRotatedBounds(topRect, 45);
    const empty = await planPoint(host, bounds.x + 5, bounds.y + 5);
    await host.mouse.click(empty.x, empty.y);
    expect(await selectedIds(host)).toEqual([]);
    const center = await planPoint(host, 600, 400);
    await host.mouse.click(center.x, center.y);
    expect(await selectedIds(host)).toEqual(["top"]);
    const bottomOnly = await planPoint(host, 450, 400);
    await host.mouse.click(bottomOnly.x, bottomOnly.y);
    expect(await selectedIds(host)).toEqual(["bottom"]);

    await host.mouse.move(empty.x, empty.y);
    await host.mouse.down();
    await host.mouse.move(empty.x + 8, empty.y + 8, { steps: 5 });
    await expect(host.locator("[data-gesture-marquee]:visible")).toBeVisible();
    await host.mouse.up();
    await expect(host.locator("[data-gesture-id][aria-pressed='true']")).toHaveCount(0);

    await selectObject(host, "top");
    const saved = waitForSlideSaved(host);
    await host.locator("[data-graphic-number-field='top.rotation']:visible").fill("30");
    await saved;
    await expect(host.locator("[data-element-id='top']:visible")).toHaveCSS("transform", /matrix/);
    const thumbnailImage = host.locator(`[data-slide-row='${slideId}']:visible`).first()
      .locator("[role='img'][aria-label='Cover']");
    await expect(thumbnailImage).toHaveCSS("transform", /matrix/);

    const pin = await startSession(host);
    await host.getByRole("button", { name: "Start", exact: true }).click();
    const projector = await (await browser.newContext({ viewport: { width: 1500, height: 900 } })).newPage();
    await projector.goto(`/s/${pin}`);
    await expect(projector.locator("[data-element-id='top']")).toHaveCSS("transform", /matrix/);
    await expect(projector.locator("[data-element-id='image']")).toHaveCSS("transform", /matrix/);
    await expect(projector.locator("[data-graphic-editor-overlay]")).toHaveCount(0);
    await expect(projector.locator("[data-rotation-handle]")).toHaveCount(0);
    await capture(projector, "projector-rotation");
    await projector.context().close();
  } finally {
    await prisma.$disconnect();
    await host.context().close();
  }
});

test("rich text cover and GIF preserve oriented rendering and media relations through history and projection", async ({ browser }) => {
  test.setTimeout(180_000);
  const directory = await mkdtemp(join(tmpdir(), "graphic-rotation-media-"));
  const host = await registerHost(browser, "graphic-rotation-media", {
    viewport: { width: 1500, height: 900 },
    reducedMotion: "reduce",
  });
  const prisma = new PrismaClient();
  try {
    const gifPath = join(directory, "rotation.gif");
    await writeFile(gifPath, await animatedGif(64, 32));
    const initial = makeGraphic({
      rich: { rect: rect(120, 120, 400, 160), rotation: 15, text: "styled", rich: true },
      cover: { rect: rect(620, 120, 360, 240), rotation: 45, image: true, alt: "Cover rotation", fit: "cover" },
      gif: { rect: rect(1080, 120, 320, 180), rotation: 90, image: true, alt: "GIF rotation" },
    });
    const slideId = await createGraphicDeck(host, prisma, initial);
    await selectObject(host, "cover");
    const coverAsset = await importSelectedImage(
      host,
      "e2e/visual/visual.spec.ts-snapshots/login-phone-chromium-linux.png",
    );
    expect(coverAsset.mime).toBe("image/png");
    let current = await readGraphic(prisma, slideId);
    const importedCover = current.elements.cover;
    if (importedCover?.kind !== "image") throw new Error("Cover image missing");
    expect(importedCover.assetId).toBe(coverAsset.assetId);
    expect(importedCover.fit).toBe("cover");
    expect(importedCover.rotation).toBe(45);

    await selectObject(host, "gif");
    const gifAsset = await importSelectedImage(host, gifPath);
    expect(gifAsset.mime).toBe("image/gif");
    current = await readGraphic(prisma, slideId);
    const importedGif = current.elements.gif;
    if (importedGif?.kind !== "image") throw new Error("GIF image missing");
    expect(importedGif.assetId).toBe(gifAsset.assetId);
    expect(importedGif.rotation).toBe(90);
    const relationsBefore = await prisma.slideMediaReference.findMany({
      where: { slideId },
      orderBy: { elementId: "asc" },
    });
    expect(relationsBefore.map((row) => ({ elementId: row.elementId, mediaId: row.mediaId }))).toEqual([
      { elementId: "cover", mediaId: coverAsset.assetId },
      { elementId: "gif", mediaId: gifAsset.assetId },
    ]);

    const editorCover = host.locator("[data-element-id='cover']:visible");
    const editorGif = host.locator("[data-element-id='gif']:visible");
    const editorRich = host.locator("[data-element-id='rich']:visible");
    await expect(editorCover).toHaveAttribute("data-media-state", "ready");
    await expect(editorCover).toHaveCSS("transform", /matrix/);
    await expect(editorCover.locator("img")).toHaveAttribute("data-media-mime", "image/png");
    await expect(editorGif).toHaveAttribute("data-media-state", "ready");
    await expect(editorGif).toHaveCSS("transform", /matrix/);
    await expect(editorGif.locator("img")).toHaveAttribute("data-media-mime", "image/gif");
    await expect(editorGif.locator("img")).toHaveAttribute("data-static-frame", "true");
    await expect(editorRich).toHaveCSS("transform", /matrix/);
    await expect(editorRich.locator("span").first()).toHaveCSS("font-weight", "700");
    await expect(editorRich.locator("span").nth(1)).toHaveCSS("font-style", "italic");

    await selectObject(host, "cover");
    const field = host.locator("[data-graphic-number-field='cover.rotation']:visible");
    let saved = waitForSlideSaved(host);
    await field.fill("135");
    await saved;
    current = await readGraphic(prisma, slideId);
    expect(current.elements.cover?.rotation).toBe(135);
    const rotatedCover = current.elements.cover;
    if (rotatedCover?.kind !== "image") throw new Error("Rotated cover missing");
    expect(rotatedCover.assetId).toBe(coverAsset.assetId);
    expect(rotatedCover.fit).toBe("cover");
    await host.locator("[data-gesture-id='cover']:visible").click();
    saved = waitForSlideSaved(host);
    await host.keyboard.press("Control+z");
    await saved;
    expect((await readGraphic(prisma, slideId)).elements.cover?.rotation).toBe(45);
    saved = waitForSlideSaved(host);
    await host.keyboard.press("Control+Shift+z");
    await saved;
    expect((await readGraphic(prisma, slideId)).elements.cover?.rotation).toBe(135);
    const relationsAfter = await prisma.slideMediaReference.findMany({
      where: { slideId },
      orderBy: { elementId: "asc" },
    });
    expect(relationsAfter.map((row) => ({ elementId: row.elementId, mediaId: row.mediaId }))).toEqual(
      relationsBefore.map((row) => ({ elementId: row.elementId, mediaId: row.mediaId })),
    );

    const pin = await startSession(host);
    await host.getByRole("button", { name: "Start", exact: true }).click();
    const context = await browser.newContext({ viewport: { width: 1500, height: 900 }, reducedMotion: "reduce" });
    const projector = await context.newPage();
    await projector.goto(`/s/${pin}`);
    await expect(projector.locator("[data-element-id='rich']")).toHaveCSS("transform", /matrix/);
    await expect(projector.locator("[data-element-id='cover']")).toHaveCSS("transform", /matrix/);
    await expect(projector.locator("[data-element-id='cover']")).toHaveAttribute("data-media-state", "ready");
    await expect(projector.locator("[data-element-id='gif']")).toHaveCSS("transform", /matrix/);
    await expect(projector.locator("[data-element-id='gif']")).toHaveAttribute("data-media-state", "ready");
    await expect(projector.locator("[data-element-id='gif'] img")).toHaveAttribute("data-static-frame", "true");
    await expect(projector.locator("[data-graphic-editor-overlay]")).toHaveCount(0);
    await expect(projector.locator("[data-rotation-handle]")).toHaveCount(0);
    await capture(projector, "projector-rotated-media");
    await context.close();
  } finally {
    await prisma.$disconnect();
    await host.context().close();
    await rm(directory, { recursive: true, force: true });
  }
});

test("mobile exposes the rotation target and accessible numeric controls without clipping", async ({ browser }) => {
  const host = await registerHost(browser, "graphic-rotation-mobile", {
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
    reducedMotion: "reduce",
  });
  const prisma = new PrismaClient();
  try {
    const initial = makeGraphic({ a: { rect: rect(400, 300, 500, 200), text: "Mobile" } });
    const slideId = await createGraphicDeck(host, prisma, initial);
    const object = host.locator("[data-gesture-id='a']:visible");
    await object.tap();
    await expect(host.locator("[data-rotation-handle='a']:visible")).toBeVisible();
    await host.locator("[data-graphic-properties]:visible").tap();
    const field = host.locator("[data-graphic-number-field='a.rotation']:visible");
    const reset = host.locator("[data-reset-graphic-rotation]:visible");
    await expect(field).toBeVisible();
    await field.scrollIntoViewIfNeeded();
    await reset.scrollIntoViewIfNeeded();
    await expect(field).toBeInViewport();
    await expect(reset).toBeInViewport();
    await capture(host, "mobile-rotation-properties");
    const box = await field.boundingBox();
    if (!box) throw new Error("Mobile rotation field missing");
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(390);
    expect(box.y).toBeGreaterThanOrEqual(0);
    expect(box.y + box.height).toBeLessThanOrEqual(844);
    let saved = waitForSlideSaved(host);
    await field.fill("45");
    await saved;
    expect((await readGraphic(prisma, slideId)).elements.a?.rotation).toBe(45);
    await expect(reset).toBeEnabled();
    saved = waitForSlideSaved(host);
    await reset.tap();
    await saved;
    expect((await readGraphic(prisma, slideId)).elements.a?.rotation).toBe(0);
  } finally {
    await prisma.$disconnect();
    await host.context().close();
  }
});

test("rotation circle target and connector stay on the measured normal", async ({ browser }) => {
  test.setTimeout(240_000);
  const measurements: Record<string, unknown>[] = [];
  for (const density of [1, 2]) {
    const host = await registerHost(browser, `graphic-rotation-alignment-${density}`, {
      viewport: { width: 1366, height: 768 },
      deviceScaleFactor: density,
      reducedMotion: "reduce",
    });
    const prisma = new PrismaClient();
    try {
      for (const angle of [0, 45, 90, -30]) {
        const initial = makeGraphic({
          a: { rect: rect(200.5, 150.25, 401, 201), rotation: contentGraphic.normalizeGraphicRotation(angle), text: "Aligned" },
        });
        if (angle === 0) await createGraphicDeck(host, prisma, initial);
        else await seedGraphic(host, prisma, initial);
        await selectObject(host, "a");
        const expectedRect = rect(200.5, 150.25, 401, 201);
        const measured = await measureRotationAlignment(host, "a", expectedRect, angle);
        expect(measured.targetCircle).toBeLessThanOrEqual(0.5);
        expect(measured.connectorTarget).toBeLessThanOrEqual(0.5);
        expect(measured.connectorNorth).toBeLessThanOrEqual(0.5);
        expect(measured.perpendicular).toBeLessThanOrEqual(0.5);
        expect(measured.zeroAbscissa).toBeLessThanOrEqual(0.5);
        measurements.push({ density, angle, pageScaleFactor: 1, ...measured });
        if (angle === 45) {
          const cdp = await host.context().newCDPSession(host);
          await cdp.send("Emulation.setPageScaleFactor", { pageScaleFactor: 1.25 });
          await host.waitForTimeout(100);
          const zoomed = await measureRotationAlignment(host, "a", expectedRect, angle);
          expect(zoomed.targetCircle).toBeLessThanOrEqual(0.5);
          expect(zoomed.connectorTarget).toBeLessThanOrEqual(0.5);
          expect(zoomed.connectorNorth).toBeLessThanOrEqual(0.5);
          expect(zoomed.perpendicular).toBeLessThanOrEqual(0.5);
          measurements.push({ density, angle, pageScaleFactor: 1.25, ...zoomed });
          await cdp.send("Emulation.setPageScaleFactor", { pageScaleFactor: 1 });
          await cdp.detach();
          if (density === 2) {
            await mkdir("test-results/content-graphic-rotation", { recursive: true });
            await host.screenshot({
              path: "test-results/content-graphic-rotation/aligned-density-2-angle-45.png",
              clip: {
                x: measured.center.x - 60,
                y: measured.center.y - 60,
                width: 120,
                height: 120,
              },
              animations: "disabled",
            });
          }
        }
      }
    } finally {
      await prisma.$disconnect();
      await host.context().close();
    }
  }
  await mkdir("test-results/content-graphic-rotation", { recursive: true });
  await writeFile(
    "test-results/content-graphic-rotation/alignment.json",
    `${JSON.stringify(measurements, null, 2)}\n`,
  );
});

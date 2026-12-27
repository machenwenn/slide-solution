import { expect, test, type Locator, type Page } from "@playwright/test";
import { PrismaClient } from "@prisma/client";
import {
  contentDataFromGraphic,
  contentGraphic,
  currentGraphicDocument,
  parseSlideData,
} from "../../packages/shared/src/index.ts";
import { registerHost, startSession } from "../support/test-utils";

function deckId(page: Page): string {
  const id = new URL(page.url()).pathname.split("/").pop();
  if (!id) throw new Error("Deck id missing");
  return id;
}

function waitForSave(host: Page) {
  return host.waitForResponse((response) => response.url().includes("decks.updateSlide") && response.ok());
}

function makeGraphic(ids: readonly string[], imageId?: string): contentGraphic.GraphicContentV2 {
  let graphic = contentGraphic.createEmptyGraphicV2();
  for (const id of ids) {
    graphic = id === imageId
      ? contentGraphic.insertGraphicImage(graphic, id).graphic
      : contentGraphic.insertGraphicText(graphic, id, { text: `Text ${id.toUpperCase()}` }).graphic;
  }
  const elements = Object.fromEntries(ids.map((id, index) => {
    const element = graphic.elements[id];
    if (!element) throw new Error(`Missing ${id}`);
    const rect = id === imageId
      ? { x: 100, y: 100, width: 300, height: 120 }
      : { x: 100 + (index % 3) * 400, y: 100 + Math.floor(index / 3) * 300, width: 300, height: 120 };
    return [id, {
      ...element,
      rect,
      rotation: id === imageId ? 45 : 0,
      ...(element.kind === "image" ? { alt: "Cover image" } : {}),
    }];
  }));
  return contentGraphic.graphicContentV2Schema.parse({
    ...graphic,
    elements,
    elementOrder: [...ids],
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

async function openLayers(host: Page): Promise<void> {
  const toggle = host.locator("[data-graphic-layers-toggle]:visible");
  await expect(toggle).toBeVisible();
  if (await toggle.getAttribute("aria-expanded") !== "true") await toggle.click();
  await expect(host.locator("[data-graphic-layers-panel]:visible")).toBeVisible();
}

async function showGraphicSlide(host: Page, slideId: string): Promise<void> {
  await host.reload();
  if ((host.viewportSize()?.width ?? 1500) < 900) {
    await host.getByRole("button", { name: "Slides", exact: true }).click();
    await host.locator(`[data-slide-row='${slideId}']:visible`).first().click();
    const edit = host.getByRole("button", { name: "Edit", exact: true });
    if (await host.locator("[data-graphic-layers-toggle]:visible").count() === 0) await edit.click();
  } else {
    await host.locator(`[data-slide-row='${slideId}']`).first().click();
  }
  await openLayers(host);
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
  await showGraphicSlide(host, slide.id);
  return slide.id;
}

async function createGraphicDeck(host: Page, prisma: PrismaClient, graphic: contentGraphic.GraphicContentV2) {
  await host.getByPlaceholder("New deck title").fill("Graphic layers");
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

async function rowIds(host: Page): Promise<string[]> {
  return host.locator("[data-graphic-layer-row]").evaluateAll((rows) =>
    rows.map((row) => row.getAttribute("data-graphic-layer-row") ?? ""),
  );
}

async function selectLayer(host: Page, id: string, additive = false): Promise<void> {
  await host.locator(`[data-graphic-layer-select='${id}']:visible`).click({
    modifiers: additive ? ["Shift"] : [],
  });
}

async function paintIds(locator: Locator): Promise<string[]> {
  const elements = await locator.evaluateAll((nodes) => nodes.map((node) => ({
    id: node.getAttribute("data-element-id") ?? "",
    depth: Number((node as HTMLElement).style.zIndex),
  })));
  return elements.sort((left, right) => left.depth - right.depth).map((element) => element.id);
}

function editorElements(host: Page): Locator {
  return host.locator("[data-slide-stage-surface]:visible").first().locator("[data-element-id]");
}

async function thumbnailPaintIds(host: Page, slideId: string, readingOrder: readonly string[]): Promise<string[]> {
  const thumbnail = host.locator(`[data-slide-row='${slideId}']:visible`).first();
  const depths = await thumbnail.locator("[aria-hidden='true'] *").evaluateAll((nodes) =>
    nodes.flatMap((node) => {
      const element = node as HTMLElement;
      return getComputedStyle(element).position === "absolute" && element.style.zIndex !== ""
        ? [Number(element.style.zIndex)]
        : [];
    }),
  );
  expect(depths).toHaveLength(readingOrder.length);
  return depths
    .map((depth, index) => ({ id: readingOrder[index] ?? "", depth }))
    .sort((left, right) => left.depth - right.depth)
    .map((element) => element.id);
}

test("layer commands preserve reading order and content, respect boundaries, and recover covered objects", async ({ browser }) => {
  const host = await registerHost(browser, "graphic-layer-commands", {
    viewport: { width: 1500, height: 900 },
    reducedMotion: "reduce",
  });
  const prisma = new PrismaClient();
  try {
    const initial = makeGraphic(["a", "b", "c", "d", "e"], "e");
    const slideId = await createGraphicDeck(host, prisma, initial);
    expect(await rowIds(host)).toEqual(["e", "d", "c", "b", "a"]);
    const writes: string[] = [];
    const moves: string[] = [];
    host.on("request", (request) => {
      if (request.url().includes("decks.updateSlide")) writes.push(request.url());
      if (request.url().includes("decks.moveSlide")) moves.push(request.url());
    });
    await selectLayer(host, "b");
    await selectLayer(host, "c", true);
    await host.locator("[data-graphic-layers-toggle]:visible").click();
    await expect(host.locator("[data-graphic-layers-panel]")).toHaveCount(0);
    await openLayers(host);
    await expect(host.locator("[data-graphic-layer-select='b']:visible")).toHaveAttribute("aria-pressed", "true");
    await expect(host.locator("[data-graphic-layer-select='c']:visible")).toHaveAttribute("aria-pressed", "true");
    let saved = waitForSave(host);
    await host.locator("[data-graphic-layer-command='forward']:visible").click();
    await saved;
    await expect(host.locator("[data-graphic-layer-command='forward']:visible")).toBeFocused();
    const forward = await readGraphic(prisma, slideId);
    expect(forward.elementOrder).toEqual(["a", "d", "b", "c", "e"]);
    expect(forward.readingOrder).toEqual(initial.readingOrder);
    expect(forward.elements).toEqual(initial.elements);
    saved = waitForSave(host);
    await host.locator("[data-graphic-layer-command='backward']:visible").click();
    await saved;
    expect((await readGraphic(prisma, slideId)).elementOrder).toEqual(initial.elementOrder);
    expect(writes).toHaveLength(2);
    expect(moves).toEqual([]);
    saved = waitForSave(host);
    await host.keyboard.press("Control+z");
    await saved;
    expect((await readGraphic(prisma, slideId)).elementOrder).toEqual(forward.elementOrder);
    saved = waitForSave(host);
    await host.keyboard.press("Control+Shift+z");
    await saved;
    expect((await readGraphic(prisma, slideId)).elementOrder).toEqual(initial.elementOrder);

    await selectLayer(host, "a");
    await expect(host.locator("[data-graphic-layer-command='back']:visible")).toBeDisabled();
    await selectLayer(host, "e");
    await expect(host.locator("[data-graphic-layer-command='front']:visible")).toBeDisabled();
    saved = waitForSave(host);
    await host.locator("[data-graphic-layer-command='back']:visible").click();
    await saved;
    const covered = await readGraphic(prisma, slideId);
    expect(covered.elementOrder).toEqual(["e", "a", "b", "c", "d"]);
    expect(covered.readingOrder).toEqual(initial.readingOrder);
    expect(covered.elements).toEqual(initial.elements);
    expect(await paintIds(editorElements(host))).toEqual(["e", "a", "b", "c", "d"]);
    expect(await thumbnailPaintIds(host, slideId, initial.readingOrder)).toEqual(["e", "a", "b", "c", "d"]);
    await selectLayer(host, "a");
    await expect(host.locator("[data-graphic-layer-select='a']:visible")).toHaveAttribute("aria-pressed", "true");
    expect(moves).toEqual([]);
  } finally {
    await prisma.$disconnect();
    await host.context().close();
  }
});

test("group drag previews insertion, restores focus, and persists the same order in editor thumbnail and projector", async ({ browser }) => {
  test.setTimeout(120_000);
  const host = await registerHost(browser, "graphic-layer-drag", {
    viewport: { width: 1500, height: 900 },
    reducedMotion: "reduce",
  });
  const prisma = new PrismaClient();
  try {
    const initial = makeGraphic(["a", "b", "c", "d", "e"], "e");
    const slideId = await createGraphicDeck(host, prisma, initial);
    await selectLayer(host, "b");
    await selectLayer(host, "d", true);
    const writes: string[] = [];
    const moves: string[] = [];
    host.on("request", (request) => {
      if (request.url().includes("decks.updateSlide")) writes.push(request.url());
      if (request.url().includes("decks.moveSlide")) moves.push(request.url());
    });
    const handle = host.locator("[data-graphic-layer-drag-handle='b']:visible");
    const topRow = host.locator("[data-graphic-layer-row='e']:visible");
    const handleBox = await handle.boundingBox();
    const topBox = await topRow.boundingBox();
    if (!handleBox || !topBox) throw new Error("Layer drag rectangles missing");
    await host.mouse.move(handleBox.x + handleBox.width / 2, handleBox.y + handleBox.height / 2);
    await host.mouse.down();
    await host.mouse.move(handleBox.x + handleBox.width / 2, topBox.y + 2, { steps: 12 });
    await expect(host.locator("[data-graphic-layer-list]")).toHaveAttribute("data-graphic-layer-dragging", "true");
    await expect(host.locator("[data-graphic-layer-insertion='0']:visible")).toBeVisible();
    const saved = waitForSave(host);
    await host.mouse.up();
    await saved;
    const dropped = await readGraphic(prisma, slideId);
    expect(dropped.elementOrder).toEqual(["a", "c", "e", "b", "d"]);
    expect(dropped.readingOrder).toEqual(initial.readingOrder);
    expect(dropped.elements).toEqual(initial.elements);
    expect(writes).toHaveLength(1);
    expect(moves).toEqual([]);
    await expect(handle).toBeFocused();
    expect(await rowIds(host)).toEqual(["d", "b", "e", "c", "a"]);

    await showGraphicSlide(host, slideId);
    expect(await rowIds(host)).toEqual(["d", "b", "e", "c", "a"]);
    expect(await paintIds(editorElements(host))).toEqual(["a", "c", "e", "b", "d"]);
    expect(await thumbnailPaintIds(host, slideId, initial.readingOrder)).toEqual(["a", "c", "e", "b", "d"]);
    const pin = await startSession(host);
    await host.getByRole("button", { name: "Start", exact: true }).click();
    const projector = await (await browser.newContext({ viewport: { width: 1500, height: 900 } })).newPage();
    await projector.goto(`/s/${pin}`);
    await expect(projector.locator("[data-element-id]")).toHaveCount(5);
    expect(await paintIds(projector.locator("[data-element-id]"))).toEqual(["a", "c", "e", "b", "d"]);
    await expect(projector.locator("[data-element-id='e']")).toHaveCSS("transform", /matrix/);
    await expect(projector.locator("[data-graphic-layers-panel]")).toHaveCount(0);
    await expect(projector.locator("[data-graphic-editor-overlay]")).toHaveCount(0);
    await projector.context().close();
  } finally {
    await prisma.$disconnect();
    await host.context().close();
  }
});

test("Escape cancels a layer drag and dropping at the current location writes nothing", async ({ browser }) => {
  const host = await registerHost(browser, "graphic-layer-cancel", {
    viewport: { width: 1500, height: 900 },
    reducedMotion: "reduce",
  });
  const prisma = new PrismaClient();
  try {
    const initial = makeGraphic(["a", "b", "c", "d", "e"], "e");
    const slideId = await createGraphicDeck(host, prisma, initial);
    await selectLayer(host, "b");
    await selectLayer(host, "d", true);
    const writes: string[] = [];
    host.on("request", (request) => {
      if (request.url().includes("decks.updateSlide")) writes.push(request.url());
    });
    const handle = host.locator("[data-graphic-layer-drag-handle='b']:visible");
    const topRow = host.locator("[data-graphic-layer-row='e']:visible");
    const handleBox = await handle.boundingBox();
    const topBox = await topRow.boundingBox();
    if (!handleBox || !topBox) throw new Error("Cancel drag rectangles missing");
    await host.mouse.move(handleBox.x + handleBox.width / 2, handleBox.y + handleBox.height / 2);
    await host.mouse.down();
    await host.mouse.move(handleBox.x + handleBox.width / 2, topBox.y + 2, { steps: 8 });
    await expect(host.locator("[data-graphic-layer-insertion]:visible")).toBeVisible();
    await host.keyboard.press("Escape");
    await expect(host.locator("[data-graphic-layer-insertion]")).toHaveCount(0);
    await host.mouse.up();
    await host.waitForTimeout(300);
    expect(writes).toEqual([]);
    expect(await readGraphic(prisma, slideId)).toEqual(initial);

    await selectLayer(host, "c");
    const currentHandle = host.locator("[data-graphic-layer-drag-handle='c']:visible");
    const currentBox = await currentHandle.boundingBox();
    if (!currentBox) throw new Error("Current-location handle missing");
    await host.mouse.move(currentBox.x + currentBox.width / 2, currentBox.y + currentBox.height / 2);
    await host.mouse.down();
    await host.mouse.move(currentBox.x + currentBox.width / 2, currentBox.y + currentBox.height / 2 + 10, { steps: 3 });
    const following = host.locator("[data-graphic-layer-row='b']:visible");
    const followingBox = await following.boundingBox();
    if (!followingBox) throw new Error("Current-location destination missing");
    await host.mouse.move(currentBox.x + currentBox.width / 2, followingBox.y + 1, { steps: 5 });
    await expect(host.locator("[data-graphic-layer-list]")).toHaveAttribute("data-graphic-layer-drop-index", "2");
    await host.mouse.up();
    await host.waitForTimeout(300);
    expect(writes).toEqual([]);
    expect(await readGraphic(prisma, slideId)).toEqual(initial);
  } finally {
    await prisma.$disconnect();
    await host.context().close();
  }
});

test("pointer cancellation, window blur, and slide changes cancel layer drags", async ({ browser }) => {
  test.setTimeout(120_000);
  const host = await registerHost(browser, "graphic-layer-interruption", {
    viewport: { width: 1500, height: 900 },
    reducedMotion: "reduce",
  });
  const prisma = new PrismaClient();
  try {
    const initial = makeGraphic(["a", "b", "c", "d", "e"], "e");
    const slideId = await createGraphicDeck(host, prisma, initial);
    const first = await prisma.slide.findUniqueOrThrow({ where: { id: slideId } });
    const second = await prisma.slide.create({
      data: {
        deckId: deckId(host),
        position: first.position + 1,
        type: "content",
        data: contentDataFromGraphic(initial),
        timerSeconds: first.timerSeconds,
        speakerNotes: null,
      },
    });
    await showGraphicSlide(host, slideId);
    await selectLayer(host, "b");
    await selectLayer(host, "d", true);
    const writes: string[] = [];
    host.on("request", (request) => {
      if (request.url().includes("decks.updateSlide")) writes.push(request.url());
    });
    const beginDrag = async () => {
      const handle = host.locator("[data-graphic-layer-drag-handle='b']:visible");
      const topRow = host.locator("[data-graphic-layer-row='e']:visible");
      const handleBox = await handle.boundingBox();
      const topBox = await topRow.boundingBox();
      if (!handleBox || !topBox) throw new Error("Interruption drag rectangles missing");
      await host.mouse.move(handleBox.x + handleBox.width / 2, handleBox.y + handleBox.height / 2);
      await host.mouse.down();
      await host.mouse.move(handleBox.x + handleBox.width / 2, topBox.y + 2, { steps: 8 });
      await expect(host.locator("[data-graphic-layer-insertion]:visible")).toBeVisible();
      return handle;
    };

    await beginDrag();
    await host.locator("[data-graphic-layer-list]").dispatchEvent("pointercancel", { pointerId: 1 });
    await expect(host.locator("[data-graphic-layer-insertion]")).toHaveCount(0);
    await host.mouse.up();

    await beginDrag();
    await host.evaluate(() => window.dispatchEvent(new Event("blur")));
    await expect(host.locator("[data-graphic-layer-insertion]")).toHaveCount(0);
    await host.mouse.up();

    await beginDrag();
    const otherSlide = host.locator(`[data-slide-row='${second.id}']`).first();
    await otherSlide.evaluate((row) => (row as HTMLElement).click());
    await expect(host.locator("[data-graphic-selected-count]:visible")).toHaveText("Selected objects: 0");
    await expect(host.locator("[data-graphic-layer-insertion]")).toHaveCount(0);
    await host.mouse.up();
    await host.waitForTimeout(300);
    expect(writes).toEqual([]);
    expect(await readGraphic(prisma, slideId)).toEqual(initial);
  } finally {
    await prisma.$disconnect();
    await host.context().close();
  }
});

test("empty layers show add guidance and mobile exposes all four commands", async ({ browser }) => {
  const host = await registerHost(browser, "graphic-layer-mobile", {
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
    reducedMotion: "reduce",
  });
  const prisma = new PrismaClient();
  try {
    const slideId = await createGraphicDeck(host, prisma, contentGraphic.createEmptyGraphicV2());
    await expect(host.getByText("No objects yet. Use the add actions above.", { exact: true })).toBeVisible();
    await expect(host.locator("[data-add-graphic-text]:visible")).toBeVisible();
    await expect(host.locator("[data-add-graphic-empty-image]:visible")).toBeVisible();
    await seedGraphic(host, prisma, makeGraphic(["a", "b", "c"]));
    for (const command of ["front", "back", "forward", "backward"]) {
      await expect(host.locator(`[data-graphic-layer-command='${command}']:visible`)).toBeVisible();
    }
    await host.locator("[data-graphic-layer-select='a']:visible").tap();
    const saved = waitForSave(host);
    await host.locator("[data-graphic-layer-command='forward']:visible").tap();
    await saved;
    expect((await readGraphic(prisma, slideId)).elementOrder).toEqual(["b", "a", "c"]);
  } finally {
    await prisma.$disconnect();
    await host.context().close();
  }
});

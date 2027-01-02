import { expect, test, type Page } from "@playwright/test";
import { PrismaClient } from "@prisma/client";
import { mkdir } from "node:fs/promises";
import {
  contentDataFromGraphic,
  contentGraphic,
  currentGraphicDocument,
  parseSlideData,
} from "../../packages/shared/src/index.ts";
import { registerHost, waitForSlideSaved } from "../support/test-utils";

interface RectSpec {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly rotation?: number;
}

const separated = {
  alpha: { x: 100, y: 100, width: 200, height: 100 },
  beta: { x: 500, y: 100, width: 200, height: 100 },
  gamma: { x: 100, y: 400, width: 200, height: 100 },
} satisfies Record<string, RectSpec>;

function deckId(page: Page): string {
  const id = new URL(page.url()).pathname.split("/").pop();
  if (!id) throw new Error("Deck id missing");
  return id;
}


function makeGraphic(rectangles: Record<string, RectSpec>): contentGraphic.GraphicContentV2 {
  let graphic = contentGraphic.createEmptyGraphicV2();
  for (const id of Object.keys(rectangles)) {
    graphic = contentGraphic.insertGraphicText(graphic, id, { text: `Text ${id}` }).graphic;
  }
  const elements = Object.fromEntries(Object.entries(graphic.elements).map(([id, element]) => {
    const rect = rectangles[id];
    if (!rect) throw new Error(`Missing rectangle for ${id}`);
    return [id, { ...element, rect, rotation: rect.rotation ?? 0 }];
  }));
  return contentGraphic.graphicContentV2Schema.parse({ ...graphic, elements });
}

async function readGraphic(prisma: PrismaClient, slideId: string): Promise<contentGraphic.GraphicContentV2> {
  const row = await prisma.slide.findUniqueOrThrow({ where: { id: slideId } });
  const data = parseSlideData(row.data);
  if (data.type !== "content") throw new Error("Content slide expected");
  const graphic = currentGraphicDocument(data.graphic);
  if (graphic?.schemaVersion !== 2) throw new Error("Version 2 graphic expected");
  return graphic;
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
  await host.reload();
  const row = host.locator(`[data-slide-row='${slide.id}']`);
  if ((host.viewportSize()?.width ?? 1500) < 900) {
    await host.getByRole("button", { name: "Slides", exact: true }).click();
    await expect(row.first()).toBeAttached();
    await host.locator(`[data-slide-row='${slide.id}']:visible`).first().click();
    await host.getByRole("button", { name: "Preview", exact: true }).click();
  } else {
    await expect(row.first()).toBeAttached();
    await row.first().click();
  }
  await expect(host.locator("[data-gesture-id='alpha']")).toBeVisible();
  return slide.id;
}

async function createGraphicDeck(host: Page, prisma: PrismaClient, graphic: contentGraphic.GraphicContentV2) {
  await host.getByPlaceholder("New deck title").fill("Collective graphic selection");
  await host.getByRole("button", { name: "Create deck", exact: true }).click();
  await expect(host).toHaveURL(/\/presentations\/[^/]+$/);
  await expect(host.getByRole("textbox", { name: "Title", exact: true })).toBeVisible();
  const addSlide = host.getByRole("button", { name: "Add slide", exact: true });
  if (await addSlide.count() === 0) await host.getByRole("button", { name: "Slides", exact: true }).click();
  await addSlide.click();
  const dialog = host.getByRole("dialog");
  const card = dialog.locator("button[data-slide-type='content']");
  await card.click();
  await expect(dialog).toHaveCount(0);
  return seedGraphic(host, prisma, graphic);
}

async function selectedIds(host: Page): Promise<string[]> {
  const ids = await host.locator("[data-gesture-id][aria-pressed='true']").evaluateAll((elements) =>
    elements.map((element) => element.getAttribute("data-gesture-id") ?? ""),
  );
  return ids.sort();
}

async function logicalPoint(host: Page, x: number, y: number) {
  const plan = await host.locator("[data-graphic-viewport='true']").boundingBox();
  if (!plan) throw new Error("Graphic plan missing");
  return { x: plan.x + x * plan.width / 1600, y: plan.y + y * plan.height / 900 };
}

async function marquee(host: Page, from: { x: number; y: number }, to: { x: number; y: number }, shift = false) {
  const start = await logicalPoint(host, from.x, from.y);
  const end = await logicalPoint(host, to.x, to.y);
  if (shift) await host.keyboard.down("Shift");
  await host.mouse.move(start.x, start.y);
  await host.mouse.down();
  await host.mouse.move(end.x, end.y, { steps: 10 });
  await expect(host.locator("[data-gesture-marquee]")).toBeVisible();
  await host.mouse.up();
  if (shift) await host.keyboard.up("Shift");
}

async function selectWithPanel(host: Page, id: string, selected: boolean) {
  const toggle = host.locator("[data-graphic-multiselect-toggle]:visible");
  if (await toggle.getAttribute("aria-pressed") !== "true") await toggle.click();
  const checkbox = host.locator(`[data-graphic-selection-checkbox='${id}']:visible`);
  if (selected) await checkbox.check();
  else await checkbox.uncheck();
}

test("ordered selection, group click, select-all and modal Escape stay editor-local", async ({ browser }) => {
  const host = await registerHost(browser, "graphic-collective-order", {
    viewport: { width: 1500, height: 900 },
    reducedMotion: "reduce",
  });
  const prisma = new PrismaClient();
  try {
    const graphic = makeGraphic(separated);
    const slideId = await createGraphicDeck(host, prisma, graphic);
    const writes: string[] = [];
    host.on("request", (request) => {
      if (request.url().includes("decks.updateSlide")) writes.push(request.url());
    });
    const alpha = host.locator("[data-gesture-id='alpha']");
    const beta = host.locator("[data-gesture-id='beta']");
    const gamma = host.locator("[data-gesture-id='gamma']");
    await alpha.click();
    await beta.click({ modifiers: ["Shift"] });
    expect(await selectedIds(host)).toEqual(["alpha", "beta"]);
    await expect(beta).toHaveAttribute("data-gesture-primary", "true");
    await expect(host.locator("[data-graphic-selected-count]:visible")).toHaveText("Selected objects: 2");
    await expect(host.getByText("Mixed values across the selected objects. Properties are unchanged.", { exact: true })).toBeVisible();
    await expect(host.locator("[data-resize-handle]")).toHaveCount(0);
    await mkdir("test-results/content-graphic-collective-selection", { recursive: true });
    await host.screenshot({
      path: "test-results/content-graphic-collective-selection/ordered.png",
      animations: "disabled",
    });
    await gamma.click({ modifiers: ["Shift"] });
    await expect(gamma).toHaveAttribute("data-gesture-primary", "true");
    await gamma.click({ modifiers: ["Shift"] });
    expect(await selectedIds(host)).toEqual(["alpha", "beta"]);
    await expect(beta).toHaveAttribute("data-gesture-primary", "true");

    const box = await alpha.boundingBox();
    if (!box) throw new Error("Alpha gesture missing");
    await host.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await host.mouse.down();
    expect(await selectedIds(host)).toEqual(["alpha", "beta"]);
    await host.mouse.up();
    expect(await selectedIds(host)).toEqual(["alpha"]);
    await expect(alpha).toHaveAttribute("data-gesture-primary", "true");

    await beta.click();
    await host.getByRole("button", { name: "Add slide", exact: true }).click();
    await expect(host.getByRole("dialog")).toBeVisible();
    await host.keyboard.press("Escape");
    await expect(host.getByRole("dialog")).toHaveCount(0);
    expect(await selectedIds(host)).toEqual(["beta"]);
    await host.waitForTimeout(1200);
    expect(writes).toEqual([]);
    expect(await readGraphic(prisma, slideId)).toEqual(graphic);

    const covered = makeGraphic({
      alpha: separated.alpha,
      beta: separated.alpha,
      gamma: { x: -500, y: -300, width: 200, height: 100 },
    });
    await seedGraphic(host, prisma, covered);
    await host.locator("[data-graphic-workspace]").focus();
    await host.keyboard.press("Control+a");
    expect(await selectedIds(host)).toEqual(["alpha", "beta", "gamma"]);
    await expect(host.locator("[data-graphic-selection-checkbox='alpha']:visible")).toBeVisible();
    await expect(host.locator("[data-graphic-selection-checkbox='gamma']:visible")).toBeChecked();
    const alphaCheckbox = host.locator("[data-graphic-selection-checkbox='alpha']:visible");
    await alphaCheckbox.focus();
    await host.keyboard.press("Enter");
    expect(await selectedIds(host)).toEqual(["beta", "gamma"]);
    await host.keyboard.press("Space");
    expect(await selectedIds(host)).toEqual(["alpha", "beta", "gamma"]);
    await expect(host.locator("[data-gesture-id='alpha']")).toHaveAttribute("data-gesture-primary", "true");
    await host.keyboard.press("Tab");
    await expect(host.locator("[data-graphic-selection-button='alpha']:visible")).toBeFocused();
    await host.keyboard.press("Enter");
    expect(await selectedIds(host)).toEqual(["alpha"]);
    expect(await readGraphic(prisma, slideId)).toEqual(covered);
  } finally {
    await prisma.$disconnect();
    await host.context().close();
  }
});

test("reverse and Shift marquees, off-plan collective drag, arrows and technical limits share exact history", async ({ browser }) => {
  test.setTimeout(180_000);
  const host = await registerHost(browser, "graphic-collective-motion", {
    viewport: { width: 1500, height: 900 },
    reducedMotion: "reduce",
  });
  const prisma = new PrismaClient();
  try {
    const initial = makeGraphic({
      alpha: separated.alpha,
      beta: separated.beta,
      gamma: { x: -500, y: 500, width: 200, height: 100 },
    });
    const slideId = await createGraphicDeck(host, prisma, initial);
    await marquee(host, { x: 750, y: 300 }, { x: 50, y: 50 });
    expect(await selectedIds(host)).toEqual(["alpha", "beta"]);
    await marquee(host, { x: 50, y: 50 }, { x: 750, y: 300 });
    expect(await selectedIds(host)).toEqual(["alpha", "beta"]);

    await host.locator("[data-gesture-id='alpha']").click();
    await marquee(host, { x: 750, y: 300 }, { x: 450, y: 50 }, true);
    expect(await selectedIds(host)).toEqual(["alpha", "beta"]);
    await marquee(host, { x: 1400, y: 800 }, { x: 1100, y: 600 }, true);
    expect(await selectedIds(host)).toEqual(["alpha", "beta"]);
    await selectWithPanel(host, "gamma", true);
    await selectWithPanel(host, "beta", false);
    expect(await selectedIds(host)).toEqual(["alpha", "gamma"]);

    const before = await readGraphic(prisma, slideId);
    const writes: string[] = [];
    host.on("request", (request) => {
      if (request.url().includes("decks.updateSlide")) writes.push(request.url());
    });
    const alpha = host.locator("[data-gesture-id='alpha']");
    const box = await alpha.boundingBox();
    if (!box) throw new Error("Collective drag target missing");
    const start = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    await host.mouse.move(start.x, start.y);
    await host.mouse.down();
    await host.mouse.move(start.x + 40, start.y + 20, { steps: 8 });
    expect(writes).toHaveLength(0);
    const saved = waitForSlideSaved(host);
    await host.mouse.up();
    await saved;
    expect(writes).toHaveLength(1);
    const moved = await readGraphic(prisma, slideId);
    const deltaX = (moved.elements.alpha?.rect.x ?? 0) - (before.elements.alpha?.rect.x ?? 0);
    const deltaY = (moved.elements.alpha?.rect.y ?? 0) - (before.elements.alpha?.rect.y ?? 0);
    expect(deltaX).toBeGreaterThan(0);
    expect(deltaY).toBeGreaterThan(0);
    expect((moved.elements.gamma?.rect.x ?? 0) - (before.elements.gamma?.rect.x ?? 0)).toBeCloseTo(deltaX, 8);
    expect((moved.elements.gamma?.rect.y ?? 0) - (before.elements.gamma?.rect.y ?? 0)).toBeCloseTo(deltaY, 8);
    expect(moved.elements.beta?.rect).toEqual(before.elements.beta?.rect);
    expect(moved.elementOrder).toEqual(before.elementOrder);
    await host.screenshot({
      path: "test-results/content-graphic-collective-selection/collective.png",
      animations: "disabled",
    });

    let replayed = waitForSlideSaved(host);
    await host.keyboard.press("Control+z");
    await replayed;
    expect(await readGraphic(prisma, slideId)).toEqual(before);
    expect(await selectedIds(host)).toEqual(["alpha", "gamma"]);
    replayed = waitForSlideSaved(host);
    await host.keyboard.press("Control+Shift+z");
    await replayed;
    expect(await readGraphic(prisma, slideId)).toEqual(moved);
    expect(await selectedIds(host)).toEqual(["alpha", "gamma"]);

    await selectWithPanel(host, "alpha", false);
    await alpha.click({ modifiers: ["Shift"] });
    expect(await selectedIds(host)).toEqual(["alpha", "gamma"]);
    await expect(alpha).toBeFocused();
    const arrowSaved = waitForSlideSaved(host);
    await host.keyboard.down("Shift");
    await host.keyboard.down("ArrowRight");
    await host.keyboard.down("ArrowDown");
    await host.keyboard.up("ArrowRight");
    await host.keyboard.up("ArrowDown");
    await host.keyboard.up("Shift");
    await arrowSaved;
    expect(writes).toHaveLength(4);
    const arrowed = await readGraphic(prisma, slideId);
    expect(arrowed.elements.alpha?.rect.x).toBe((moved.elements.alpha?.rect.x ?? 0) + 10);
    expect(arrowed.elements.alpha?.rect.y).toBe((moved.elements.alpha?.rect.y ?? 0) + 10);
    expect(arrowed.elements.gamma?.rect.x).toBe((moved.elements.gamma?.rect.x ?? 0) + 10);
    expect(arrowed.elements.gamma?.rect.y).toBe((moved.elements.gamma?.rect.y ?? 0) + 10);
    expect(arrowed.elements.beta?.rect).toEqual(moved.elements.beta?.rect);

    const beforeEscape = await readGraphic(prisma, slideId);
    const escapeBox = await alpha.boundingBox();
    if (!escapeBox) throw new Error("Escape gesture target missing");
    const escapeStart = { x: escapeBox.x + escapeBox.width / 2, y: escapeBox.y + escapeBox.height / 2 };
    await host.mouse.move(escapeStart.x, escapeStart.y);
    await host.mouse.down();
    await host.mouse.move(escapeStart.x + 50, escapeStart.y + 25, { steps: 5 });
    await host.keyboard.press("Escape");
    await host.mouse.up();
    await host.waitForTimeout(300);
    expect(writes).toHaveLength(4);
    expect(await readGraphic(prisma, slideId)).toEqual(beforeEscape);

    const limited = makeGraphic({
      alpha: separated.alpha,
      beta: { x: contentGraphic.GRAPHIC_COORDINATE_LIMIT, y: 100, width: 200, height: 100 },
    });
    await seedGraphic(host, prisma, limited);
    await selectWithPanel(host, "beta", true);
    await host.locator("[data-gesture-id='alpha']").click({ modifiers: ["Shift"] });
    const beforeLimitWrites = writes.length;
    await host.keyboard.down("Shift");
    await host.keyboard.press("ArrowRight");
    await host.waitForTimeout(300);
    expect(writes).toHaveLength(beforeLimitWrites);
    const limitSaved = waitForSlideSaved(host);
    await host.keyboard.press("ArrowDown");
    await limitSaved;
    await host.keyboard.up("Shift");
    const atLimit = await readGraphic(prisma, slideId);
    expect(atLimit.elements.alpha?.rect.x).toBe(limited.elements.alpha?.rect.x);
    expect(atLimit.elements.beta?.rect.x).toBe(contentGraphic.GRAPHIC_COORDINATE_LIMIT);
    expect(atLimit.elements.alpha?.rect.y).toBe((limited.elements.alpha?.rect.y ?? 0) + 10);
    expect(atLimit.elements.beta?.rect.y).toBe((limited.elements.beta?.rect.y ?? 0) + 10);
  } finally {
    await prisma.$disconnect();
    await host.context().close();
  }
});

test("block duplication and deletion replay selection with one transaction and enforce capacity", async ({ browser }) => {
  test.setTimeout(150_000);
  const host = await registerHost(browser, "graphic-collective-blocks", {
    viewport: { width: 1500, height: 900 },
    reducedMotion: "reduce",
  });
  const prisma = new PrismaClient();
  try {
    const initial = makeGraphic({ alpha: separated.alpha, beta: separated.beta });
    const slideId = await createGraphicDeck(host, prisma, initial);
    await host.locator("[data-gesture-id='alpha']").click();
    await host.locator("[data-gesture-id='beta']").click({ modifiers: ["Shift"] });
    const writes: string[] = [];
    host.on("request", (request) => {
      if (request.url().includes("decks.updateSlide")) writes.push(request.url());
    });
    let saved = waitForSlideSaved(host);
    await host.keyboard.press("Control+d");
    await saved;
    expect(writes).toHaveLength(1);
    const duplicated = await readGraphic(prisma, slideId);
    const copies = duplicated.elementOrder.filter((id) => !initial.elements[id]);
    expect(copies).toHaveLength(2);
    expect(await selectedIds(host)).toEqual(copies.sort());
    saved = waitForSlideSaved(host);
    await host.keyboard.press("Control+z");
    await saved;
    expect(await readGraphic(prisma, slideId)).toEqual(initial);
    expect(await selectedIds(host)).toEqual([]);
    saved = waitForSlideSaved(host);
    await host.keyboard.press("Control+Shift+z");
    await saved;
    expect(await readGraphic(prisma, slideId)).toEqual(duplicated);
    expect(await selectedIds(host)).toEqual(copies.sort());
    await host.evaluate(() => {
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    });
    await host.keyboard.press("Delete");
    await host.waitForTimeout(300);
    expect(writes).toHaveLength(3);
    expect(await readGraphic(prisma, slideId)).toEqual(duplicated);
    await host.locator("[data-graphic-workspace]").focus();
    saved = waitForSlideSaved(host);
    await host.keyboard.press("Delete");
    await saved;
    expect(await readGraphic(prisma, slideId)).toEqual(initial);
    expect(await selectedIds(host)).toEqual([]);
    saved = waitForSlideSaved(host);
    await host.keyboard.press("Control+z");
    await saved;
    expect(await readGraphic(prisma, slideId)).toEqual(duplicated);
    expect(await selectedIds(host)).toEqual(copies.sort());
    expect(writes).toHaveLength(5);

    let full = contentGraphic.createEmptyGraphicV2();
    for (let index = 0; index < 31; index += 1) {
      full = contentGraphic.insertGraphicText(full, `text-${index}`).graphic;
    }
    const alpha = full.elements["text-0"];
    if (!alpha) throw new Error("Capacity fixture missing");
    full = contentGraphic.graphicContentV2Schema.parse({
      ...full,
      elements: { ...full.elements, alpha: { ...alpha, id: "alpha" } },
      elementOrder: [...full.elementOrder, "alpha"],
      readingOrder: [...full.readingOrder, "alpha"],
    });
    await seedGraphic(host, prisma, full);
    await host.locator("[data-graphic-workspace]").focus();
    await host.keyboard.press("Control+a");
    await expect(host.locator("[data-duplicate-graphic-element]:visible")).toBeDisabled();
    await expect(host.locator("p:visible").filter({ hasText: "The selection exceeds the 32-object or 8-image-zone limit." })).toBeVisible();
  } finally {
    await prisma.$disconnect();
    await host.context().close();
  }
});

test("selection changes during an in-flight autosave stay local and preserve the saved document", async ({ browser }) => {
  const host = await registerHost(browser, "graphic-collective-autosave", {
    viewport: { width: 1500, height: 900 },
    reducedMotion: "reduce",
  });
  const prisma = new PrismaClient();
  let releaseGate = () => undefined;
  const gate = new Promise<void>((resolve) => { releaseGate = resolve; });
  try {
    const slideId = await createGraphicDeck(host, prisma, makeGraphic({
      alpha: separated.alpha,
      beta: separated.beta,
    }));
    await host.locator("[data-gesture-id='alpha']").click();
    let markStarted = () => undefined;
    const started = new Promise<void>((resolve) => { markStarted = resolve; });
    let intercept = true;
    await host.route("**/api/trpc/decks.updateSlide*", async (route) => {
      if (!intercept) return route.continue();
      intercept = false;
      markStarted();
      await gate;
      await route.continue().catch(() => undefined);
    });
    const writes: string[] = [];
    host.on("request", (request) => {
      if (request.url().includes("decks.updateSlide")) writes.push(request.url());
    });
    const saved = waitForSlideSaved(host);
    await host.locator("[data-graphic-number-field='alpha.x']:visible").fill("140");
    await started;
    await host.locator("[data-gesture-id='beta']").click({ modifiers: ["Shift"] });
    expect(await selectedIds(host)).toEqual(["alpha", "beta"]);
    releaseGate();
    await saved;
    expect(await selectedIds(host)).toEqual(["alpha", "beta"]);
    expect((await readGraphic(prisma, slideId)).elements.alpha?.rect.x).toBe(140);
    await host.waitForTimeout(300);
    expect(writes).toHaveLength(1);
  } finally {
    releaseGate();
    await prisma.$disconnect();
    await host.context().close();
  }
});

test("Escape hierarchy, Chinese IME and twenty reused-ID slide changes preserve local state", async ({ browser }) => {
  test.setTimeout(180_000);
  const host = await registerHost(browser, "graphic-collective-escape", {
    viewport: { width: 1500, height: 900 },
    reducedMotion: "reduce",
  });
  const prisma = new PrismaClient();
  try {
    const graphic = makeGraphic({ alpha: separated.alpha, beta: separated.beta });
    const firstId = await createGraphicDeck(host, prisma, graphic);
    const alpha = host.locator("[data-gesture-id='alpha']");
    await alpha.click();
    await alpha.press("Enter");
    const text = host.locator("[data-graphic-text-input='alpha']");
    await expect(text).toBeFocused();
    await host.keyboard.press("Escape");
    await expect(alpha).toBeFocused();
    expect(await selectedIds(host)).toEqual(["alpha"]);
    await host.keyboard.press("Escape");
    expect(await selectedIds(host)).toEqual([]);

    await alpha.click();
    await alpha.press("Enter");
    await expect(text).toBeFocused();
    const cdp = await host.context().newCDPSession(host);
    await cdp.send("Input.imeSetComposition", {
      text: "你",
      selectionStart: 1,
      selectionEnd: 1,
      replacementStart: 0,
      replacementEnd: 0,
    });
    await host.keyboard.press("Control+a");
    expect(await selectedIds(host)).toEqual(["alpha"]);
    await cdp.send("Input.insertText", { text: "你" });
    await host.evaluate(() => window.dispatchEvent(new Event("blur")));
    await expect(text).toHaveValue(/你/);
    expect(await text.inputValue()).not.toContain("你你");
    await cdp.detach();

    const first = await prisma.slide.findUniqueOrThrow({ where: { id: firstId } });
    const second = await prisma.slide.create({
      data: {
        deckId: deckId(host),
        position: first.position + 1,
        type: "content",
        data: contentDataFromGraphic(graphic),
        timerSeconds: first.timerSeconds,
        speakerNotes: null,
      },
    });
    await host.reload();
    for (let index = 0; index < 20; index += 1) {
      const id = index % 2 === 0 ? second.id : firstId;
      await host.locator(`[data-slide-row='${id}']`).first().click();
      await expect(host.locator("[data-graphic-selected-count]:visible")).toHaveText("Selected objects: 0");
      await expect(host.locator("[data-gesture-id][aria-pressed='true']")).toHaveCount(0);
      await expect(host.locator("[data-graphic-text-input]")).toHaveCount(0);
    }
  } finally {
    await prisma.$disconnect();
    await host.context().close();
  }
});

test("mobile explicit multiple selection uses panel checkboxes and preserves background touch sweeping", async ({ browser }) => {
  test.setTimeout(120_000);
  const host = await registerHost(browser, "graphic-collective-mobile", {
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
    reducedMotion: "reduce",
  });
  const prisma = new PrismaClient();
  try {
    await createGraphicDeck(host, prisma, makeGraphic(separated));
    await host.locator("[data-gesture-id='alpha']").tap();
    await host.locator("[data-graphic-properties]:visible").tap();
    await host.locator("[data-graphic-multiselect-toggle]:visible").tap();
    await host.locator("[data-graphic-selection-checkbox='beta']:visible").tap();
    await host.locator("[data-graphic-selection-checkbox='gamma']:visible").tap();
    await expect(host.locator("[data-graphic-selected-count]:visible")).toHaveText("Selected objects: 3");
    for (const id of ["alpha", "beta", "gamma"]) {
      await expect(host.locator(`[data-graphic-selection-checkbox='${id}']:visible`)).toBeChecked();
    }
    await expect(host.locator("[data-resize-handle]")).toHaveCount(0);
    await host.getByRole("button", { name: "Preview", exact: true }).tap();
    await expect(host.locator("[data-gesture-id][aria-pressed='true']")).toHaveCount(3);
    expect(await selectedIds(host)).toEqual(["alpha", "beta", "gamma"]);
    await host.screenshot({
      path: "test-results/content-graphic-collective-selection/mobile.png",
      animations: "disabled",
    });
    await expect(host.locator("[data-gesture-background]")).toHaveCSS("touch-action", "pan-y");
    const cdp = await host.context().newCDPSession(host);
    const point = await logicalPoint(host, 1400, 800);
    await cdp.send("Input.dispatchTouchEvent", {
      type: "touchStart",
      touchPoints: [{ x: point.x, y: point.y }],
    });
    await cdp.send("Input.dispatchTouchEvent", {
      type: "touchMove",
      touchPoints: [{ x: point.x, y: point.y - 80 }],
    });
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await expect(host.locator("[data-gesture-marquee]")).toHaveCount(0);
    expect(await selectedIds(host)).toEqual(["alpha", "beta", "gamma"]);
    await host.locator("[data-graphic-workspace]:visible").tap({ position: { x: 4, y: 4 } });
    await expect.poll(() => selectedIds(host)).toEqual([]);
    await expect(host.locator("[data-resize-handle]")).toHaveCount(0);
    await expect(host.locator("[data-rotation-handle]")).toHaveCount(0);
  } finally {
    await prisma.$disconnect();
    await host.context().close();
  }
});

test("workspace margins clear selection without writes or gesture-induced deselection", async ({ browser }) => {
  const host = await registerHost(browser, "graphic-workspace-deselection", {
    viewport: { width: 1366, height: 768 },
    reducedMotion: "reduce",
  });
  const prisma = new PrismaClient();
  try {
    const graphic = makeGraphic(separated);
    const slideId = await createGraphicDeck(host, prisma, graphic);
    const alpha = host.locator("[data-gesture-id='alpha']");
    const beta = host.locator("[data-gesture-id='beta']");
    await alpha.click();
    await beta.click({ modifiers: ["Shift"] });
    expect(await selectedIds(host)).toEqual(["alpha", "beta"]);
    const activeBefore = await host.locator("[data-slide-row][aria-current='true']:visible").getAttribute("data-slide-row");
    const undoDisabledBefore = await host.getByRole("button", { name: "Undo", exact: true }).isDisabled();
    const writes: string[] = [];
    host.on("request", (request) => {
      if (request.url().includes("/api/trpc/decks.")) writes.push(request.url());
    });
    const workspace = host.locator("[data-graphic-workspace]:visible");
    await workspace.click({ position: { x: 4, y: 4 } });
    await expect.poll(() => selectedIds(host)).toEqual([]);
    await expect(host.locator("[data-resize-handle]")).toHaveCount(0);
    await expect(host.locator("[data-rotation-handle]")).toHaveCount(0);
    await expect(host.locator(`[data-slide-row='${slideId}']`).first()).toHaveAttribute("aria-current", "true");
    expect(await host.locator("[data-slide-row][aria-current='true']:visible").getAttribute("data-slide-row")).toBe(activeBefore);
    await workspace.click({ position: { x: 4, y: 4 } });
    await host.waitForTimeout(300);
    expect(writes).toEqual([]);
    expect(await readGraphic(prisma, slideId)).toEqual(graphic);
    expect(await host.getByRole("button", { name: "Undo", exact: true }).isDisabled()).toBe(undoDisabledBefore);

    await alpha.click();
    const rotation = await host.locator("[data-rotation-handle='alpha']:visible").boundingBox();
    if (!rotation) throw new Error("Rotation target missing");
    await host.mouse.click(rotation.x + rotation.width / 2, rotation.y + rotation.height / 2);
    expect(await selectedIds(host)).toEqual(["alpha"]);
    const box = await alpha.boundingBox();
    if (!box) throw new Error("Movement target missing");
    await host.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await host.mouse.down();
    const workspaceBox = await workspace.boundingBox();
    if (!workspaceBox) throw new Error("Workspace missing");
    const saved = waitForSlideSaved(host);
    await host.mouse.move(workspaceBox.x + 4, workspaceBox.y + 4, { steps: 8 });
    await host.mouse.up();
    await saved;
    expect(await selectedIds(host)).toEqual(["alpha"]);
    expect(await host.locator("[data-slide-row][aria-current='true']:visible").getAttribute("data-slide-row")).toBe(activeBefore);
  } finally {
    await prisma.$disconnect();
    await host.context().close();
  }
});

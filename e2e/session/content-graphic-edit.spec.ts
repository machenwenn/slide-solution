import { expect, test, type Page } from "@playwright/test";
import { PrismaClient } from "@prisma/client";
import { mkdir } from "node:fs/promises";
import { createDeckWithSlide, fillEmptyGraphicZone, registerHost } from "../support/test-utils";

interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

interface GraphicElement {
  id: string;
  kind: string;
  role: string;
  rect: Rect;
  fontSize?: number;
  color?: string;
  align?: string;
  paragraphs?: Array<{ segments: Array<{ text: string; bold: boolean; italic: boolean }> }>;
}

interface GraphicDocument {
  preset: string;
  imageSide?: string;
  elements: Record<string, GraphicElement>;
  elementOrder: string[];
}

interface DeckSlide {
  id: string;
  data: {
    type: string;
    title: string;
    body: string;
    graphic?: GraphicDocument;
  };
  timerSeconds: number | null;
  speakerNotes: string | null;
  imageId: string | null;
  version: number;
}

interface DeckResponse {
  id: string;
  version: number;
  structureVersion: number;
  slides: DeckSlide[];
}

async function readDeck(host: Page): Promise<DeckResponse> {
  const deckId = new URL(host.url()).pathname.split("/").pop();
  const cookies = await host.context().cookies();
  const cookie = cookies.map((entry) => `${entry.name}=${entry.value}`).join("; ");
  const input = encodeURIComponent(JSON.stringify({ "0": { json: { id: deckId } } }));
  const response = await host.request.get(`/api/trpc/decks.get?batch=1&input=${input}`, {
    headers: { cookie },
  });
  const body = await response.json() as Array<{ result?: { data?: { json?: DeckResponse } } }>;
  const deck = body[0]?.result?.data?.json;
  if (!deck) throw new Error("Deck response missing");
  return deck;
}

async function addGraphic(host: Page, preset: "title" | "text-image" | "quote"): Promise<void> {
  await host.getByRole("button", { name: "Add slide", exact: true }).click();
  const dialog = host.getByRole("dialog");
  await dialog.locator("[data-graphic-models]").click();
  const created = host.waitForResponse((response) =>
    response.url().includes("decks.addSlide") && response.ok(),
  );
  await dialog.locator(`[data-graphic-preset="${preset}"]`).click();
  await created;
  await expect(dialog).toHaveCount(0);
  if (preset === "title") {
    await fillEmptyGraphicZone(host, "title", "Presentation title");
    await fillEmptyGraphicZone(host, "subtitle", "Supporting subtitle");
  } else if (preset === "text-image") {
    await fillEmptyGraphicZone(host, "title", "Presentation title");
    await fillEmptyGraphicZone(host, "text", "Write your text here");
  } else {
    await fillEmptyGraphicZone(host, "quote", "Enter a memorable quote");
    await fillEmptyGraphicZone(host, "attribution", "Quote author");
  }
}

function waitForSave(host: Page) {
  return host.waitForResponse((response) =>
    response.url().includes("decks.updateSlide") && response.ok(),
  );
}

async function setNumericRect(host: Page, id: string, rect: Rect): Promise<void> {
  for (const field of ["x", "y", "width", "height"] as const) {
    const input = host.locator(`[data-graphic-number-field='${id}.${field}']`);
    const value = String(rect[field]);
    if (await input.inputValue() === value) continue;
    const saved = waitForSave(host);
    await input.fill(value);
    await saved;
  }
}

function expectRectClose(actual: Rect, expected: Rect): void {
  for (const field of ["x", "y", "width", "height"] as const) {
    expect(actual[field]).toBeCloseTo(expected[field], 3);
  }
}

function element(slide: DeckSlide | undefined, role: string): GraphicElement {
  const found = Object.values(slide?.data.graphic?.elements ?? {}).find((candidate) => candidate.role === role);
  if (!found) throw new Error(`Missing ${role} element`);
  return found;
}

test("direct text, style and numeric editing persist with isolated undo and redo", async ({ browser }) => {
  const host = await registerHost(browser, "graphic-edit");
  await createDeckWithSlide(host, "content", "Graphic direct editing", { legacyContent: true });
  await expect(host.getByRole("dialog")).toHaveCount(0);
  await addGraphic(host, "title");
  const gesture = host.locator("[data-gesture-id^='title-']");
  await expect(gesture).toBeVisible();
  await gesture.click();
  await gesture.press("Enter");
  const text = host.locator("[data-graphic-text-input^='title-']");
  await expect(text).toBeVisible();
  await expect(text).toBeFocused();
  let saved = waitForSave(host);
  await text.fill("Hello 和 😀\nSecond line");
  await saved;
  await expect(text).toBeFocused();
  await expect(text).toHaveValue("Hello 和 😀\nSecond line");

  await text.evaluate((element: HTMLTextAreaElement) => element.setSelectionRange(0, 5));
  saved = waitForSave(host);
  await host.getByRole("button", { name: "Bold", exact: true }).click();
  await saved;
  const partial = element((await readDeck(host)).slides[1], "title");
  expect(partial.paragraphs?.[0]?.segments[0]).toMatchObject({ text: "Hello", bold: true });
  expect(partial.paragraphs?.flatMap((paragraph) => paragraph.segments).every((segment) => segment.bold)).toBe(false);
  await text.evaluate((element: HTMLTextAreaElement) => element.setSelectionRange(element.value.length, element.value.length));
  saved = waitForSave(host);
  await host.getByRole("button", { name: "Bold", exact: true }).click();
  await saved;
  saved = waitForSave(host);
  await host.getByRole("button", { name: "Italic", exact: true }).click();
  await saved;
  saved = waitForSave(host);
  await host.getByRole("combobox", { name: "Alignment" }).selectOption("right");
  await saved;
  saved = waitForSave(host);
  await host.getByLabel("Color", { exact: true }).fill("#112233");
  await saved;
  saved = waitForSave(host);
  await host.locator("[data-graphic-number-field$='.fontSize']").fill("64");
  await saved;
  saved = waitForSave(host);
  const x = host.locator("[data-graphic-number-field^='title-'][data-graphic-number-field$='.x']");
  await x.fill("140");
  await saved;
  await expect(host.getByText("All changes saved")).toBeVisible();

  let slide = (await readDeck(host)).slides[1];
  let title = element(slide, "title");
  expect(title.rect.x).toBe(140);
  expect(title.fontSize).toBe(64);
  expect(title.color).toBe("#112233");
  expect(title.align).toBe("right");
  expect(title.paragraphs?.flatMap((paragraph) => paragraph.segments).every((segment) => segment.bold && segment.italic)).toBe(true);
  expect(slide?.data.title).toBe("Hello 和 😀\nSecond line");

  saved = waitForSave(host);
  await host.keyboard.press("Control+z");
  await saved;
  slide = (await readDeck(host)).slides[1];
  expect(element(slide, "title").rect.x).toBe(120);
  expect(element(slide, "title").fontSize).toBe(64);
  await expect(x).toHaveValue("120");
  saved = waitForSave(host);
  await host.keyboard.press("Control+Shift+z");
  await saved;
  expect(element((await readDeck(host)).slides[1], "title").rect.x).toBe(140);
  await expect(x).toHaveValue("140");

  await host.reload();
  slide = (await readDeck(host)).slides[1];
  title = element(slide, "title");
  expect(title.rect.x).toBe(140);
  expect(title.fontSize).toBe(64);
  expect(slide?.data.title).toBe("Hello 和 😀\nSecond line");
});

test("pointer and numeric geometry save on commit and recenter is reversible", async ({ browser }) => {
  const host = await registerHost(browser, "graphic-gesture");
  await createDeckWithSlide(host, "content", "Graphic gestures", { legacyContent: true });
  await expect(host.getByRole("dialog")).toHaveCount(0);
  await addGraphic(host, "text-image");
  const before = element((await readDeck(host)).slides[1], "title");
  const writes: string[] = [];
  host.on("request", (request) => {
    if (request.url().includes("decks.updateSlide")) writes.push(request.url());
  });
  const gesture = host.locator("[data-gesture-id^='title-']");
  const box = await gesture.boundingBox();
  if (!box) throw new Error("Missing title gesture box");
  const start = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  await host.mouse.move(start.x, start.y);
  await host.mouse.down();
  await host.mouse.move(start.x + 60, start.y + 35, { steps: 8 });
  expect(writes).toEqual([]);
  const saved = waitForSave(host);
  await host.mouse.up();
  await saved;
  expect(writes).toHaveLength(1);
  const moved = element((await readDeck(host)).slides[1], "title");
  expect(moved.rect.x).not.toBe(before.rect.x);
  expect(moved.rect.y).not.toBe(before.rect.y);

  const image = element((await readDeck(host)).slides[1], "image");
  await host.getByRole("combobox", { name: "Object to edit" }).selectOption(image.id);
  for (const [field, value] of [["x", -120], ["y", -60], ["width", 1800], ["height", 1000]] as const) {
    const saved = waitForSave(host);
    await host.locator(`[data-graphic-number-field='${image.id}.${field}']`).fill(String(value));
    await saved;
  }
  expect(element((await readDeck(host)).slides[1], "image").rect).toEqual({
    x: -120,
    y: -60,
    width: 1800,
    height: 1000,
  });

  const recentered = waitForSave(host);
  await host.locator("[data-recenter-graphic-element]").click();
  await recentered;
  const centered = element((await readDeck(host)).slides[1], "image").rect;
  expect(centered).toEqual({ x: -100, y: -50, width: 1800, height: 1000 });
  const undone = waitForSave(host);
  await host.keyboard.press("Control+z");
  await undone;
  expect(element((await readDeck(host)).slides[1], "image").rect).toEqual({
    x: -120,
    y: -60,
    width: 1800,
    height: 1000,
  });
  const redone = waitForSave(host);
  await host.keyboard.press("Control+Shift+z");
  await redone;
  expect(element((await readDeck(host)).slides[1], "image").rect).toEqual(centered);

  const plan = await host.locator("[data-graphic-viewport='true']").boundingBox();
  if (!plan) throw new Error("Missing graphic plan");
  const startOffPlanDrag = { x: plan.x + plan.width * 0.9, y: plan.y + plan.height * 0.95 };
  const writesBeforeDrag = writes.length;
  await host.mouse.move(startOffPlanDrag.x, startOffPlanDrag.y);
  await host.mouse.down();
  await host.mouse.move(startOffPlanDrag.x - 120, startOffPlanDrag.y - 80, { steps: 8 });
  expect(writes).toHaveLength(writesBeforeDrag);
  const dragSaved = waitForSave(host);
  await host.mouse.up();
  await dragSaved;
  expect(writes).toHaveLength(writesBeforeDrag + 1);
  const dragged = element((await readDeck(host)).slides[1], "image").rect;
  expect(dragged.x).toBeLessThan(centered.x);
  expect(dragged.y).toBeLessThan(centered.y);
  expect(dragged.x).toBeLessThan(0);
  expect(dragged.y).toBeLessThan(0);
});

test("eight handles resize outside the plan without an off-center jump", async ({ browser }) => {
  const host = await registerHost(browser, "graphic-outside-handles", { viewport: { width: 1440, height: 900 } });
  await createDeckWithSlide(host, "content", "Graphic outside handles", { legacyContent: true });
  await expect(host.getByRole("dialog")).toHaveCount(0);
  await addGraphic(host, "text-image");
  const image = element((await readDeck(host)).slides[1], "image");
  await host.getByRole("combobox", { name: "Object to edit" }).selectOption(image.id);
  await setNumericRect(host, image.id, { x: 1400, y: 300, width: 240, height: 240 });

  const handles = host.locator(`[data-gesture-owner='${image.id}'][data-resize-handle]`);
  await expect(handles).toHaveCount(8);
  const east = host.locator(`[data-gesture-owner='${image.id}'][data-resize-handle='e']`);
  const target = await east.boundingBox();
  const plan = await host.locator("[data-graphic-viewport='true']").boundingBox();
  if (!target || !plan) throw new Error("Missing east handle or graphic plan");
  const center = { x: target.x + target.width / 2, y: target.y + target.height / 2 };
  expect(center.x).toBeGreaterThan(plan.x + plan.width);
  const visual = await east.locator("span").boundingBox();
  if (!visual) throw new Error("Missing east handle visual");
  expect(visual.width).toBeCloseTo(10, 1);
  expect(visual.height).toBeCloseTo(10, 1);
  const hitHandle = await host.evaluate((point) => {
    const hit = document.elementFromPoint(point.x, point.y);
    return hit?.closest("[data-resize-handle]")?.getAttribute("data-resize-handle") ?? null;
  }, center);
  expect(hitHandle).toBe("e");

  await mkdir("test-results/content-graphic-handles", { recursive: true });
  await host.screenshot({ path: "test-results/content-graphic-handles/before-outside-resize.png", animations: "disabled" });
  const before = element((await readDeck(host)).slides[1], "image").rect;
  const writes: string[] = [];
  host.on("request", (request) => {
    if (request.url().includes("decks.updateSlide")) writes.push(request.url());
  });
  const start = { x: center.x - 12, y: center.y + 4 };
  await host.mouse.move(start.x, start.y);
  await host.mouse.down();
  await host.mouse.move(start.x + 6, start.y, { steps: 2 });
  expect(writes).toHaveLength(0);
  const saved = waitForSave(host);
  await host.mouse.up();
  await saved;
  expect(writes).toHaveLength(1);
  const after = element((await readDeck(host)).slides[1], "image").rect;
  expect(after.x).toBe(before.x);
  expect(after.y).toBe(before.y);
  expect(after.height).toBe(before.height);
  expect(after.width).toBeCloseTo(before.width + 6 * 1600 / plan.width, 3);
  await host.screenshot({ path: "test-results/content-graphic-handles/after-outside-resize.png", animations: "disabled" });

  const undone = waitForSave(host);
  await host.keyboard.press("Control+z");
  await undone;
  expect(element((await readDeck(host)).slides[1], "image").rect).toEqual(before);
});

test("viewport changes cancel temporary gestures without a save", async ({ browser }) => {
  const host = await registerHost(browser, "graphic-viewport-cancel");
  await createDeckWithSlide(host, "content", "Graphic viewport cancel", { legacyContent: true });
  await expect(host.getByRole("dialog")).toHaveCount(0);
  await addGraphic(host, "title");
  const before = element((await readDeck(host)).slides[1], "title");
  const writes: string[] = [];
  host.on("request", (request) => {
    if (request.url().includes("decks.updateSlide")) writes.push(request.url());
  });
  const gesture = host.locator(`[data-gesture-id='${before.id}']`);
  const box = await gesture.boundingBox();
  if (!box) throw new Error("Missing title gesture box");
  const start = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  await host.mouse.move(start.x, start.y);
  await host.mouse.down();
  await host.mouse.move(start.x + 60, start.y + 35, { steps: 8 });
  await host.setViewportSize({ width: 1000, height: 700 });
  await host.mouse.up();
  await host.waitForTimeout(400);
  expect(writes).toEqual([]);
  expect(element((await readDeck(host)).slides[1], "title").rect).toEqual(before.rect);

  await host.locator("[data-graphic-object-selector]").selectOption(before.id);
  const saved = waitForSave(host);
  await host.locator(`[data-graphic-number-field='${before.id}.x']`).fill("-120");
  await saved;
  expect(element((await readDeck(host)).slides[1], "title").rect.x).toBe(-120);
});

test("quote gesture moves attribution by the same logical delta", async ({ browser }) => {
  const host = await registerHost(browser, "graphic-quote");
  await createDeckWithSlide(host, "content", "Graphic quote", { legacyContent: true });
  await expect(host.getByRole("dialog")).toHaveCount(0);
  await addGraphic(host, "quote");
  const beforeSlide = (await readDeck(host)).slides[1];
  const beforeQuote = element(beforeSlide, "quote");
  const beforeAttribution = element(beforeSlide, "attribution");
  const gesture = host.locator("[data-gesture-id^='quote-']");
  const box = await gesture.boundingBox();
  if (!box) throw new Error("Missing quote gesture box");
  const saved = waitForSave(host);
  await host.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await host.mouse.down();
  await host.mouse.move(box.x + box.width / 2 + 50, box.y + box.height / 2 + 25, { steps: 8 });
  await host.mouse.up();
  await saved;
  const afterSlide = (await readDeck(host)).slides[1];
  const afterQuote = element(afterSlide, "quote");
  const afterAttribution = element(afterSlide, "attribution");
  const delta = { x: afterQuote.rect.x - beforeQuote.rect.x, y: afterQuote.rect.y - beforeQuote.rect.y };
  expect(delta.x).not.toBe(0);
  expect(delta.y).not.toBe(0);
  expect(afterAttribution.rect.x - beforeAttribution.rect.x).toBeCloseTo(delta.x, 10);
  expect(afterAttribution.rect.y - beforeAttribution.rect.y).toBeCloseTo(delta.y, 10);

  const numericSave = waitForSave(host);
  await host.locator(`[data-graphic-number-field='${afterQuote.id}.x']`).fill(String(afterQuote.rect.x + 25));
  await numericSave;
  const individuallyMoved = (await readDeck(host)).slides[1];
  expect(element(individuallyMoved, "quote").rect.x).toBe(afterQuote.rect.x + 25);
  expect(element(individuallyMoved, "attribution").rect).toEqual(afterAttribution.rect);
});

test("present allows visible text overflow on an unselected slide", async ({ browser }) => {
  const host = await registerHost(browser, "graphic-overflow");
  await createDeckWithSlide(host, "content", "Graphic overflow", { legacyContent: true });
  await expect(host.getByRole("dialog")).toHaveCount(0);
  await addGraphic(host, "title");
  await host.locator("[data-gesture-id^='title-']").dblclick();
  const text = host.locator("[data-graphic-text-input^='title-']");
  await expect(text).toBeFocused();
  const saved = waitForSave(host);
  await text.fill("W".repeat(200));
  await saved;
  await expect(host.getByText("All changes saved")).toBeVisible();
  const overflowing = host.locator("[data-element-id^='title-']");
  await expect(overflowing).toHaveCSS("overflow", "visible");
  await expect(overflowing).not.toHaveAttribute("data-overflow", "true");
  const dimensions = await overflowing.evaluate((element: HTMLElement) => ({
    client: element.clientHeight,
    scroll: element.scrollHeight,
  }));
  expect(dimensions.scroll).toBeGreaterThan(dimensions.client);

  await host.getByRole("button", { name: "Add slide", exact: true }).click();
  const dialog = host.getByRole("dialog");
  const added = host.waitForResponse((response) => response.url().includes("decks.addSlide") && response.ok());
  await dialog.locator("[data-slide-type='content']").click();
  await added;
  await expect(dialog).toHaveCount(0);
  await expect(host.getByText(/overflows on slide/)).toHaveCount(0);
  await host.getByRole("button", { name: "Present", exact: true }).click();
  await expect(host).toHaveURL(/\/host\/\d{6}\?sessionId=/);
});

test("invalid numeric input stays local and recovers without an invalid save", async ({ browser }) => {
  const host = await registerHost(browser, "graphic-invalid");
  await createDeckWithSlide(host, "content", "Graphic invalid input", { legacyContent: true });
  await expect(host.getByRole("dialog")).toHaveCount(0);
  await addGraphic(host, "title");
  await host.locator("[data-gesture-id^='title-']").click();
  const x = host.locator("[data-graphic-number-field^='title-'][data-graphic-number-field$='.x']");
  const writes: string[] = [];
  host.on("request", (request) => {
    if (request.url().includes("decks.updateSlide")) writes.push(request.url());
  });
  await x.fill("");
  await expect(x).toHaveValue("");
  await expect(host.getByText(/Some graphic fields need attention/)).toBeVisible();
  await host.waitForTimeout(1200);
  expect(writes).toEqual([]);
  const saved = waitForSave(host);
  await x.fill("140");
  await saved;
  expect(writes).toHaveLength(1);
  expect(element((await readDeck(host)).slides[1], "title").rect.x).toBe(140);
});

test("mobile properties open from the selected object and preserve selection on return", async ({ browser }) => {
  const host = await registerHost(browser, "graphic-mobile");
  await createDeckWithSlide(host, "content", "Graphic mobile", { legacyContent: true });
  await expect(host.getByRole("dialog")).toHaveCount(0);
  await addGraphic(host, "title");
  await host.setViewportSize({ width: 390, height: 844 });
  await host.locator("[data-gesture-id^='title-']").click();
  const properties = host.locator("[data-graphic-properties]");
  await expect(properties).toBeVisible();
  await properties.click();
  await expect(host.locator("[data-graphic-text-input^='title-']")).toBeVisible();
  await host.getByRole("button", { name: "Preview", exact: true }).click();
  await expect(host.locator("[data-graphic-text-input^='title-']")).toBeHidden();
  await expect(properties).toBeVisible();
  await properties.click();
  await expect(host.locator("[data-graphic-text-input^='title-']")).toBeVisible();
});

test("off-plan pointer, keyboard and numeric geometry agree across history and reload", async ({ browser }) => {
  const host = await registerHost(browser, "graphic-geometry-acceptance", { viewport: { width: 1440, height: 900 } });
  await createDeckWithSlide(host, "content", "Graphic geometry acceptance", { legacyContent: true });
  await expect(host.getByRole("dialog")).toHaveCount(0);
  await addGraphic(host, "text-image");
  const initial = element((await readDeck(host)).slides[1], "title");
  await host.locator("[data-graphic-object-selector]").selectOption(initial.id);
  const origin = { x: 0, y: 0, width: 400, height: 300 };
  const target = { x: -120, y: -60, width: 400, height: 300 };
  await setNumericRect(host, initial.id, origin);

  const gesture = host.locator(`[data-gesture-id='${initial.id}']`);
  await gesture.click();
  const keyboardSaved = waitForSave(host);
  await host.keyboard.down("Shift");
  for (let index = 0; index < 12; index += 1) await host.keyboard.down("ArrowLeft");
  for (let index = 0; index < 6; index += 1) await host.keyboard.down("ArrowUp");
  await host.keyboard.up("ArrowLeft");
  await host.keyboard.up("ArrowUp");
  await host.keyboard.up("Shift");
  await keyboardSaved;
  expect(element((await readDeck(host)).slides[1], "title").rect).toEqual(target);

  await setNumericRect(host, initial.id, origin);
  const plan = await host.locator("[data-graphic-viewport='true']").boundingBox();
  const box = await gesture.boundingBox();
  if (!plan || !box) throw new Error("Missing geometry acceptance rectangles");
  const start = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  await host.mouse.move(start.x, start.y);
  await host.mouse.down();
  await host.mouse.move(start.x - 120 * plan.width / 1600, start.y - 60 * plan.height / 900, { steps: 8 });
  const pointerSaved = waitForSave(host);
  await host.mouse.up();
  await pointerSaved;
  expectRectClose(element((await readDeck(host)).slides[1], "title").rect, target);

  let saved = waitForSave(host);
  await host.keyboard.press("Control+z");
  await saved;
  expect(element((await readDeck(host)).slides[1], "title").rect).toEqual(origin);
  saved = waitForSave(host);
  await host.keyboard.press("Control+Shift+z");
  await saved;
  expectRectClose(element((await readDeck(host)).slides[1], "title").rect, target);
  saved = waitForSave(host);
  await host.keyboard.press("Control+z");
  await saved;
  await setNumericRect(host, initial.id, target);
  expect(element((await readDeck(host)).slides[1], "title").rect).toEqual(target);

  await host.reload();
  expect(element((await readDeck(host)).slides[1], "title").rect).toEqual(target);
});

test("present after a drop waits for the slow save and freezes exactly one latest session", async ({ browser }) => {
  const host = await registerHost(browser, "graphic-drop-present-acceptance", { viewport: { width: 1440, height: 900 } });
  await createDeckWithSlide(host, "content", "Graphic drop present acceptance", { legacyContent: true });
  await expect(host.getByRole("dialog")).toHaveCount(0);
  await addGraphic(host, "text-image");
  const deckId = new URL(host.url()).pathname.split("/").pop();
  if (!deckId) throw new Error("Missing drop-present deck");
  const initial = element((await readDeck(host)).slides[1], "title");
  await host.locator("[data-graphic-object-selector]").selectOption(initial.id);
  await setNumericRect(host, initial.id, { x: 0, y: 0, width: initial.rect.width, height: initial.rect.height });

  let release = () => undefined;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  let markStarted = () => undefined;
  const started = new Promise<void>((resolve) => { markStarted = resolve; });
  let intercept = true;
  await host.route("**/api/trpc/decks.updateSlide*", async (route) => {
    if (!intercept) {
      await route.continue();
      return;
    }
    intercept = false;
    markStarted();
    await gate;
    await route.continue().catch(() => undefined);
  });
  const prisma = new PrismaClient();
  try {
    const gesture = host.locator(`[data-gesture-id='${initial.id}']`);
    const plan = await host.locator("[data-graphic-viewport='true']").boundingBox();
    const box = await gesture.boundingBox();
    if (!plan || !box) throw new Error("Missing drop-present rectangles");
    const start = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    await host.mouse.move(start.x, start.y);
    await host.mouse.down();
    await host.mouse.move(start.x - 120 * plan.width / 1600, start.y - 60 * plan.height / 900, { steps: 8 });
    await host.mouse.up();
    await started;
    await host.getByRole("button", { name: "Present", exact: true }).click();
    await host.waitForTimeout(300);
    expect(host.url()).toContain(`/presentations/${deckId}`);
    expect(await prisma.gameSession.count({ where: { deckId } })).toBe(0);
    release();
    await expect(host).toHaveURL(/\/host\/\d{6}\?sessionId=/, { timeout: 20_000 });

    const currentDeck = await prisma.deck.findUniqueOrThrow({
      where: { id: deckId },
      include: { slides: { orderBy: { position: "asc" } } },
    });
    const sessions = await prisma.gameSession.findMany({
      where: { deckId },
      include: { slides: { orderBy: { position: "asc" } } },
    });
    expect(sessions).toHaveLength(1);
    const currentData = currentDeck.slides[1]?.data as unknown as DeckSlide["data"] | undefined;
    const frozenData = sessions[0]?.slides[1]?.data as unknown as DeckSlide["data"] | undefined;
    expect(frozenData).toEqual(currentData);
    const currentTitle = Object.values(currentData?.graphic?.elements ?? {}).find((candidate) => candidate.role === "title");
    const frozenTitle = Object.values(frozenData?.graphic?.elements ?? {}).find((candidate) => candidate.role === "title");
    if (!currentTitle || !frozenTitle) throw new Error("Missing frozen drop-present title");
    expect(frozenTitle.rect).toEqual(currentTitle.rect);
    expectRectClose(frozenTitle.rect, { x: -120, y: -60, width: initial.rect.width, height: initial.rect.height });
  } finally {
    release();
    await prisma.$disconnect();
  }
});

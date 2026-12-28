import { expect, test, type Page } from "@playwright/test";
import { addGraphicSlide, createDeckWithSlide, registerHost, waitForSlideSaved } from "../support/test-utils";

// Graphic content editing: direct text, style and numeric editing with
// isolated undo/redo, pointer and numeric geometry commit, text overflow on
// present, invalid numeric input recovery, and mobile properties panel.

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
  await addGraphicSlide(host, preset);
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
  let saved = waitForSlideSaved(host);
  await text.fill("Hello 和 😀\nSecond line");
  await saved;
  await expect(text).toBeFocused();
  await expect(text).toHaveValue("Hello 和 😀\nSecond line");

  await text.evaluate((element: HTMLTextAreaElement) => element.setSelectionRange(0, 5));
  saved = waitForSlideSaved(host);
  await host.getByRole("button", { name: "Bold", exact: true }).click();
  await saved;
  const partial = element((await readDeck(host)).slides[1], "title");
  expect(partial.paragraphs?.[0]?.segments[0]).toMatchObject({ text: "Hello", bold: true });
  expect(partial.paragraphs?.flatMap((paragraph) => paragraph.segments).every((segment) => segment.bold)).toBe(false);
  await text.evaluate((element: HTMLTextAreaElement) => element.setSelectionRange(element.value.length, element.value.length));
  saved = waitForSlideSaved(host);
  await host.getByRole("button", { name: "Bold", exact: true }).click();
  await saved;
  saved = waitForSlideSaved(host);
  await host.getByRole("button", { name: "Italic", exact: true }).click();
  await saved;
  saved = waitForSlideSaved(host);
  await host.getByRole("combobox", { name: "Alignment" }).selectOption("right");
  await saved;
  saved = waitForSlideSaved(host);
  await host.getByLabel("Color", { exact: true }).fill("#112233");
  await saved;
  saved = waitForSlideSaved(host);
  await host.locator("[data-graphic-number-field$='.fontSize']").fill("64");
  await saved;
  saved = waitForSlideSaved(host);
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

  saved = waitForSlideSaved(host);
  await host.keyboard.press("Control+z");
  await saved;
  slide = (await readDeck(host)).slides[1];
  expect(element(slide, "title").rect.x).toBe(120);
  expect(element(slide, "title").fontSize).toBe(64);
  await expect(x).toHaveValue("120");
  saved = waitForSlideSaved(host);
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
  await host.getByRole("combobox", { name: "Object to edit" }).selectOption(before.id);
  await expect(host.locator(`[data-graphic-number-field='${before.id}.x']`)).toBeVisible();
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
  const saved = waitForSlideSaved(host);
  await host.mouse.up();
  await saved;
  expect(writes).toHaveLength(1);
  const moved = element((await readDeck(host)).slides[1], "title");
  expect(moved.rect.x).not.toBe(before.rect.x);
  expect(moved.rect.y).not.toBe(before.rect.y);

  const image = element((await readDeck(host)).slides[1], "image");
  await host.getByRole("combobox", { name: "Object to edit" }).selectOption(image.id);
  for (const [field, value] of [["x", -120], ["y", -60], ["width", 1800], ["height", 1000]] as const) {
    const saved = waitForSlideSaved(host);
    await host.locator(`[data-graphic-number-field='${image.id}.${field}']`).fill(String(value));
    await saved;
  }
  expect(element((await readDeck(host)).slides[1], "image").rect).toEqual({
    x: -120,
    y: -60,
    width: 1800,
    height: 1000,
  });

  const recentered = waitForSlideSaved(host);
  await host.locator("[data-recenter-graphic-element]").click();
  await recentered;
  const centered = element((await readDeck(host)).slides[1], "image").rect;
  expect(centered).toEqual({ x: -100, y: -50, width: 1800, height: 1000 });
  const undone = waitForSlideSaved(host);
  await host.keyboard.press("Control+z");
  await undone;
  expect(element((await readDeck(host)).slides[1], "image").rect).toEqual({
    x: -120,
    y: -60,
    width: 1800,
    height: 1000,
  });
  const redone = waitForSlideSaved(host);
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
  const dragSaved = waitForSlideSaved(host);
  await host.mouse.up();
  await dragSaved;
  expect(writes).toHaveLength(writesBeforeDrag + 1);
  const dragged = element((await readDeck(host)).slides[1], "image").rect;
  expect(dragged.x).toBeLessThan(centered.x);
  expect(dragged.y).toBeLessThan(centered.y);
  expect(dragged.x).toBeLessThan(0);
  expect(dragged.y).toBeLessThan(0);
});

test("present allows visible text overflow on an unselected slide", async ({ browser }) => {
  const host = await registerHost(browser, "graphic-overflow");
  await createDeckWithSlide(host, "content", "Graphic overflow", { legacyContent: true });
  await expect(host.getByRole("dialog")).toHaveCount(0);
  await addGraphic(host, "title");
  await host.locator("[data-gesture-id^='title-']").dblclick();
  const text = host.locator("[data-graphic-text-input^='title-']");
  await expect(text).toBeFocused();
  const saved = waitForSlideSaved(host);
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
  const saved = waitForSlideSaved(host);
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


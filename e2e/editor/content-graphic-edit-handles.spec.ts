import { expect, test, type Page } from "@playwright/test";
import { mkdir } from "node:fs/promises";
import { addGraphicSlide, createDeckWithSlide, registerHost, waitForSlideSaved } from "../support/test-utils";

// Graphic resize handles and gestures: eight-handle resize outside the plan
// without off-center jump, viewport changes cancelling temporary gestures,
// and quote gesture moving attribution by the same logical delta.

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


async function setNumericRect(host: Page, id: string, rect: Rect): Promise<void> {
  for (const field of ["x", "y", "width", "height"] as const) {
    const input = host.locator(`[data-graphic-number-field='${id}.${field}']`);
    const value = String(rect[field]);
    if (await input.inputValue() === value) continue;
    const saved = waitForSlideSaved(host);
    await input.fill(value);
    await saved;
  }
}


function element(slide: DeckSlide | undefined, role: string): GraphicElement {
  const found = Object.values(slide?.data.graphic?.elements ?? {}).find((candidate) => candidate.role === role);
  if (!found) throw new Error(`Missing ${role} element`);
  return found;
}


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
  const saved = waitForSlideSaved(host);
  await host.mouse.up();
  await saved;
  expect(writes).toHaveLength(1);
  const after = element((await readDeck(host)).slides[1], "image").rect;
  expect(after.x).toBe(before.x);
  expect(after.y).toBe(before.y);
  expect(after.height).toBe(before.height);
  expect(after.width).toBeCloseTo(before.width + 6 * 1600 / plan.width, 3);
  await host.screenshot({ path: "test-results/content-graphic-handles/after-outside-resize.png", animations: "disabled" });

  const undone = waitForSlideSaved(host);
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
  const saved = waitForSlideSaved(host);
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
  await host.getByRole("combobox", { name: "Object to edit" }).selectOption(beforeQuote.id);
  await expect(host.locator(`[data-graphic-number-field='${beforeQuote.id}.x']`)).toBeVisible();
  const gesture = host.locator("[data-gesture-id^='quote-']");
  const box = await gesture.boundingBox();
  if (!box) throw new Error("Missing quote gesture box");
  const saved = waitForSlideSaved(host);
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

  const numericSave = waitForSlideSaved(host);
  await host.locator(`[data-graphic-number-field='${afterQuote.id}.x']`).fill(String(afterQuote.rect.x + 25));
  await numericSave;
  const individuallyMoved = (await readDeck(host)).slides[1];
  expect(element(individuallyMoved, "quote").rect.x).toBe(afterQuote.rect.x + 25);
  expect(element(individuallyMoved, "attribution").rect).toEqual(afterAttribution.rect);
});


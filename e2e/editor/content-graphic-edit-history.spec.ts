import { expect, test, type Page } from "@playwright/test";
import { PrismaClient } from "@prisma/client";
import { addGraphicSlide, createDeckWithSlide, registerHost, waitForSlideSaved } from "../support/test-utils";

// Graphic geometry across history: off-plan pointer, keyboard and numeric
// geometry agree across undo/redo and reload; present after a drop waits for
// the slow save and freezes exactly one latest session.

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
  const keyboardSaved = waitForSlideSaved(host);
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
  await host.keyboard.down("Alt");
  await host.mouse.move(start.x, start.y);
  await host.mouse.down();
  await host.mouse.move(start.x - 120 * plan.width / 1600, start.y - 60 * plan.height / 900, { steps: 8 });
  const pointerSaved = waitForSlideSaved(host);
  await host.mouse.up();
  await host.keyboard.up("Alt");
  await pointerSaved;
  expectRectClose(element((await readDeck(host)).slides[1], "title").rect, target);

  let saved = waitForSlideSaved(host);
  await host.keyboard.press("Control+z");
  await saved;
  expect(element((await readDeck(host)).slides[1], "title").rect).toEqual(origin);
  saved = waitForSlideSaved(host);
  await host.keyboard.press("Control+Shift+z");
  await saved;
  expectRectClose(element((await readDeck(host)).slides[1], "title").rect, target);
  saved = waitForSlideSaved(host);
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
    await host.keyboard.down("Alt");
    await host.mouse.move(start.x, start.y);
    await host.mouse.down();
    await host.mouse.move(start.x - 120 * plan.width / 1600, start.y - 60 * plan.height / 900, { steps: 8 });
    await host.mouse.up();
    await host.keyboard.up("Alt");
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

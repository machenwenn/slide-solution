import { expect, test, type Page, type Request } from "@playwright/test";
import { PrismaClient } from "@prisma/client";
import { createDeckWithSlide, registerHost } from "../support/test-utils";

interface GraphicSlideData {
  type: string;
  title: string;
  body: string;
  graphic?: {
    preset?: string;
    elements?: Record<string, { id?: string; kind?: string; assetId?: string | null }>;
  };
}

interface DeckSlide {
  id: string;
  data: GraphicSlideData;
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
  const body = await response.json() as Array<{
    result?: { data?: { json?: DeckResponse } };
    error?: { message?: string };
  }>;
  const deck = body[0]?.result?.data?.json;
  if (!deck) throw new Error(body[0]?.error?.message ?? "Deck response missing");
  return deck;
}

async function addGraphic(host: Page, preset: "title" | "text-image" | "quote"): Promise<void> {
  await host.getByRole("button", { name: "Add slide", exact: true }).click();
  const dialog = host.getByRole("dialog");
  await dialog.locator("[data-graphic-models]").click();
  await expect(dialog.getByRole("heading", { name: "Choose a graphic model" })).toBeVisible();
  const created = host.waitForResponse((response) =>
    response.url().includes("decks.addSlide") && response.ok(),
  );
  await dialog.locator(`[data-graphic-preset="${preset}"]`).click();
  await created;
  await expect(dialog).toHaveCount(0);
}

function waitForSave(host: Page) {
  return host.waitForResponse((response) =>
    response.url().includes("decks.updateSlide") && response.ok(),
  );
}

function watchWrites(host: Page): { writes: string[]; stop: () => void } {
  const writes: string[] = [];
  const listener = (request: Request) => {
    if (request.url().includes("decks.addSlide") || request.url().includes("decks.updateSlide")) {
      writes.push(request.url());
    }
  };
  host.on("request", listener);
  return { writes, stop: () => host.off("request", listener) };
}

test("graphic picker cancel writes nothing and all three V1 presets survive reload", async ({ browser }) => {
  const host = await registerHost(browser, "graphic-create");
  await createDeckWithSlide(host, "content", "Graphic creation");
  await expect(host.getByRole("dialog")).toHaveCount(0);
  await expect(host.getByRole("textbox", { name: "Body" })).toBeVisible();

  const watched = watchWrites(host);
  await host.getByRole("button", { name: "Add slide", exact: true }).click();
  const dialog = host.getByRole("dialog");
  await dialog.locator("[data-graphic-models]").click();
  await expect(dialog.locator("[data-graphic-preset]:not([data-graphic-preset='blank'])")).toHaveCount(3);
  await expect(dialog.locator("[data-graphic-preset='blank']")).toBeVisible();
  await dialog.getByRole("button", { name: "Back", exact: true }).click();
  await expect(dialog.locator("[data-slide-type='content']")).toBeVisible();
  await dialog.getByRole("button", { name: "Close", exact: true }).click();
  await host.waitForTimeout(1200);
  expect(watched.writes).toEqual([]);
  watched.stop();

  await addGraphic(host, "title");
  await addGraphic(host, "text-image");
  await addGraphic(host, "quote");
  await host.reload();
  await expect(host.getByRole("textbox", { name: "Body" })).toBeVisible();

  const deck = await readDeck(host);
  expect(deck.slides).toHaveLength(4);
  expect(deck.slides[0]?.data.graphic).toBeUndefined();
  expect(deck.slides.slice(1).map((slide) => slide.data.graphic?.preset)).toEqual([
    "title",
    "text-image",
    "quote",
  ]);
  expect(deck.slides.slice(1).map((slide) => [slide.data.title, slide.data.body])).toEqual([
    ["Presentation title", "Supporting subtitle"],
    ["Presentation title", "Write your text here"],
    ["Quote author", "Enter a memorable quote"],
  ]);
  const textImage = deck.slides[2];
  expect(textImage?.imageId).toBeNull();
  expect(Object.values(textImage?.data.graphic?.elements ?? {}).find((element) => element.kind === "image")?.assetId).toBeNull();

  for (const slide of deck.slides.slice(1)) {
    await host.locator(`[data-slide-row="${slide.id}"]`).click();
    await expect(host.getByText("Select an object on the slide to edit its properties.")).toBeVisible();
  }
  await host.getByRole("button", { name: "Present", exact: true }).click();
  await expect(host).toHaveURL(/\/host\/\d{6}\?sessionId=/);
});

test("conversion preview is read-only and undo and redo normalize content duration", async ({ browser }) => {
  const host = await registerHost(browser, "graphic-convert");
  await createDeckWithSlide(host, "content", "Graphic conversion");
  await expect(host.getByRole("dialog")).toHaveCount(0);
  await host.getByRole("main").getByRole("textbox", { name: "Title", exact: true }).fill("Exact legacy title");
  await host.getByRole("textbox", { name: "Body" }).fill("First line\nSecond line é和 😀");
  await host.locator("#speaker-note").fill("Private note");
  await expect(host.getByText("All changes saved")).toBeVisible();
  await expect.poll(async () => (await readDeck(host)).slides[0]?.speakerNotes).toBe("Private note");
  const initial = (await readDeck(host)).slides[0];
  if (!initial) throw new Error("Legacy slide missing");
  const prisma = new PrismaClient();
  try {
    await prisma.slide.update({ where: { id: initial.id }, data: { timerSeconds: 45 } });
  } finally {
    await prisma.$disconnect();
  }
  const openingWrites = watchWrites(host);
  await host.reload();
  await expect(host.getByRole("spinbutton", { name: /Duration/ })).toHaveCount(0);
  await host.waitForTimeout(1200);
  expect(openingWrites.writes).toEqual([]);
  openingWrites.stop();
  const before = (await readDeck(host)).slides[0];
  if (!before) throw new Error("Legacy slide missing");
  expect(before.timerSeconds).toBe(45);

  const watched = watchWrites(host);
  await host.locator("[data-convert-graphic]").click();
  await expect(host.getByRole("heading", { name: "Choose a graphic model" })).toBeVisible();
  await expect(host.locator("[data-graphic-preset]")).toHaveCount(3);
  await host.getByRole("button", { name: "Back", exact: true }).click();
  await host.waitForTimeout(1200);
  expect(watched.writes).toEqual([]);
  watched.stop();

  await host.locator("[data-convert-graphic]").click();
  const converted = host.waitForResponse((response) =>
    response.url().includes("decks.updateSlide") && response.ok(),
  );
  await host.locator("[data-graphic-preset='quote']").click();
  await converted;
  await expect(host.getByText("All changes saved")).toBeVisible();
  const convertedSlide = (await readDeck(host)).slides[0];
  expect(convertedSlide?.data.graphic?.preset).toBe("quote");
  expect(convertedSlide?.timerSeconds).toBeNull();
  expect(convertedSlide?.speakerNotes).toBe("Private note");
  await expect(host.getByRole("spinbutton", { name: /Duration/ })).toHaveCount(0);

  const undone = host.waitForResponse((response) =>
    response.url().includes("decks.updateSlide") && response.ok(),
  );
  await host.keyboard.press("Control+z");
  await undone;
  await expect(host.getByText("All changes saved")).toBeVisible();
  const legacySlide = (await readDeck(host)).slides[0];
  expect(legacySlide?.data).toEqual(before.data);
  expect(legacySlide?.timerSeconds).toBeNull();
  expect(legacySlide?.speakerNotes).toBe("Private note");
  expect(legacySlide?.imageId).toBe(before.imageId);

  const redone = host.waitForResponse((response) =>
    response.url().includes("decks.updateSlide") && response.ok(),
  );
  await host.keyboard.press("Control+Shift+z");
  await redone;
  await expect(host.getByText("All changes saved")).toBeVisible();
  expect((await readDeck(host)).slides[0]?.data.graphic?.preset).toBe("quote");
  expect((await readDeck(host)).slides[0]?.timerSeconds).toBeNull();
});

test("all empty presets present without media requests or a gray empty image", async ({ browser }) => {
  const host = await registerHost(browser, "graphic-empty-launch");
  await createDeckWithSlide(host, "content", "Graphic empty launch");
  await expect(host.getByRole("dialog")).toHaveCount(0);
  for (const preset of ["title", "text-image", "quote"] as const) {
    await addGraphic(host, preset);
    const slide = (await readDeck(host)).slides.at(-1);
    for (const element of Object.values(slide?.data.graphic?.elements ?? {})) {
      if (element.kind !== "text" || !element.id) continue;
      const gesture = host.locator(`[data-gesture-id='${element.id}']`);
      await gesture.dblclick();
      const input = host.locator(`[data-graphic-text-input^='${element.id}']`);
      await expect(input).toBeFocused();
      const saved = waitForSave(host);
      await input.fill("");
      await saved;
      const selector = host.locator("[data-graphic-object-selector]");
      await selector.selectOption("");
      await selector.selectOption(element.id);
      await expect(input).toBeVisible();
      await expect(gesture).toBeVisible();
    }
  }
  const deck = await readDeck(host);
  const textImage = deck.slides.find((slide) => slide.data.graphic?.preset === "text-image");
  if (!textImage) throw new Error("Missing empty text-image slide");
  await host.locator(`[data-slide-row="${textImage.id}"]`).click();
  const emptyImage = host.locator("[data-element-id^='image-'][data-media-state='empty']");
  await expect(emptyImage).toBeVisible();
  await expect(emptyImage).not.toHaveClass(/bg-surface-muted/);
  const mediaRequests: string[] = [];
  host.on("request", (request) => {
    if (new URL(request.url()).pathname.startsWith("/api/media/")) mediaRequests.push(request.url());
  });
  await host.getByRole("button", { name: "Present", exact: true }).click();
  await expect(host).toHaveURL(/\/host\/\d{6}\?sessionId=/);
  expect(mediaRequests).toEqual([]);
});

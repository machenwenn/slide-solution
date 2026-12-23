import { expect, test, type Page, type Request } from "@playwright/test";
import { createDeckWithSlide, registerHost } from "../support/test-utils";

interface GraphicSlideData {
  type: string;
  title: string;
  body: string;
  graphic?: {
    preset?: string;
    elements?: Record<string, { kind?: string; assetId?: string | null }>;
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

test("graphic picker cancel writes nothing and all three presets survive reload", async ({ browser }) => {
  const host = await registerHost(browser, "graphic-create");
  await createDeckWithSlide(host, "content", "Graphic creation");
  await expect(host.getByRole("dialog")).toHaveCount(0);
  await expect(host.getByRole("textbox", { name: "Body" })).toBeVisible();

  const watched = watchWrites(host);
  await host.getByRole("button", { name: "Add slide", exact: true }).click();
  const dialog = host.getByRole("dialog");
  await dialog.locator("[data-graphic-models]").click();
  await expect(dialog.locator("[data-graphic-preset]")).toHaveCount(3);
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
    await expect(host.getByText("Graphic editing is not activated. The existing layout remains read-only.")).toBeVisible();
  }
});

test("conversion preview is read-only and one undo and redo restore exact content", async ({ browser }) => {
  const host = await registerHost(browser, "graphic-convert");
  await createDeckWithSlide(host, "content", "Graphic conversion");
  await expect(host.getByRole("dialog")).toHaveCount(0);
  await host.getByRole("main").getByRole("textbox", { name: "Title", exact: true }).fill("Exact legacy title");
  await host.getByRole("textbox", { name: "Body" }).fill("First line\nSecond line é和 😀");
  await host.getByRole("spinbutton", { name: /Duration/ }).fill("45");
  await host.locator("#speaker-note").fill("Private note");
  await expect(host.getByText("All changes saved")).toBeVisible();
  await expect.poll(async () => (await readDeck(host)).slides[0]?.speakerNotes).toBe("Private note");
  const before = (await readDeck(host)).slides[0];
  if (!before) throw new Error("Legacy slide missing");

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
  expect(convertedSlide?.timerSeconds).toBe(45);
  expect(convertedSlide?.speakerNotes).toBe("Private note");

  const undone = host.waitForResponse((response) =>
    response.url().includes("decks.updateSlide") && response.ok(),
  );
  await host.keyboard.press("Control+z");
  await undone;
  await expect(host.getByText("All changes saved")).toBeVisible();
  const legacySlide = (await readDeck(host)).slides[0];
  expect(legacySlide?.data).toEqual(before.data);
  expect(legacySlide?.timerSeconds).toBe(45);
  expect(legacySlide?.speakerNotes).toBe("Private note");
  expect(legacySlide?.imageId).toBe(before.imageId);

  const redone = host.waitForResponse((response) =>
    response.url().includes("decks.updateSlide") && response.ok(),
  );
  await host.keyboard.press("Control+Shift+z");
  await redone;
  await expect(host.getByText("All changes saved")).toBeVisible();
  expect((await readDeck(host)).slides[0]?.data.graphic?.preset).toBe("quote");
});

test("present explains and blocks a text-image graphic without an image", async ({ browser }) => {
  const host = await registerHost(browser, "graphic-launch");
  await createDeckWithSlide(host, "content", "Graphic launch guard");
  await expect(host.getByRole("dialog")).toHaveCount(0);
  await addGraphic(host, "text-image");
  await host.getByRole("button", { name: "Present", exact: true }).click();
  await expect(host.getByText("Add an image to every Text and image slide before presenting.")).toBeVisible();
  await expect(host).toHaveURL(/\/presentations\/[^/]+$/);
});

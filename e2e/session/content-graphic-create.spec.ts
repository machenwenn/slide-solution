import { expect, test, type Page, type Request } from "@playwright/test";
import { PrismaClient } from "@prisma/client";
import { createDeckWithSlide, registerHost } from "../support/test-utils";

interface GraphicSlideData {
  type: string;
  title: string;
  body: string;
  graphic?: {
    schemaVersion?: number;
    preset?: string;
    originPreset?: string;
    elements?: Record<string, {
      id?: string;
      kind?: string;
      role?: string;
      assetId?: string | null;
      rect?: { x: number; y: number; width: number; height: number };
      paragraphs?: Array<{ segments: Array<{ text: string }> }>;
    }>;
    elementOrder?: string[];
    readingOrder?: string[];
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

type ContentLayout = "title-content" | "title-subtitle" | "blank" | "text-image" | "quote";

async function addGraphic(host: Page, layout: ContentLayout): Promise<void> {
  await host.getByRole("button", { name: "Add slide", exact: true }).click();
  const dialog = host.getByRole("dialog");
  await dialog.locator("[data-graphic-models]").click();
  await expect(dialog.getByRole("heading", { name: "Choose a content layout" })).toBeVisible();
  const created = host.waitForResponse((response) =>
    response.url().includes("decks.addSlide") && response.ok(),
  );
  await dialog.locator(`[data-content-layout="${layout}"]`).click();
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

function graphicRoles(slide: DeckSlide | undefined): Array<string | undefined> {
  const graphic = slide?.data.graphic;
  if (!graphic) return [];
  return (graphic.elementOrder ?? []).map((id) => graphic.elements?.[id]?.role);
}

test("layout picker cancel writes nothing and five canonical layouts survive reload without placeholder text", async ({ browser }) => {
  const host = await registerHost(browser, "graphic-create");
  await createDeckWithSlide(host, "content", "Graphic creation", { legacyContent: true });
  await expect(host.getByRole("dialog")).toHaveCount(0);
  await expect(host.getByRole("textbox", { name: "Body" })).toBeVisible();

  const watched = watchWrites(host);
  await host.getByRole("button", { name: "Add slide", exact: true }).click();
  const dialog = host.getByRole("dialog");
  await dialog.locator("[data-graphic-models]").click();
  await expect(dialog.getByRole("heading", { name: "Choose a content layout" })).toBeVisible();
  await expect(dialog.locator("[data-content-layout]")).toHaveCount(5);
  await dialog.getByRole("button", { name: "Back", exact: true }).click();
  await expect(dialog.locator("[data-slide-type='content']")).toBeVisible();
  await dialog.getByRole("button", { name: "Close", exact: true }).click();
  await host.waitForTimeout(1200);
  expect(watched.writes).toEqual([]);
  watched.stop();

  const layouts: ContentLayout[] = ["title-content", "title-subtitle", "blank", "text-image", "quote"];
  for (const layout of layouts) await addGraphic(host, layout);
  await host.reload();
  await expect(host.getByRole("textbox", { name: "Body" })).toBeVisible();

  const deck = await readDeck(host);
  expect(deck.slides).toHaveLength(6);
  expect(deck.slides[0]?.data.graphic).toBeUndefined();
  const created = deck.slides.slice(1);
  expect(created.map((slide) => slide.data.graphic?.schemaVersion)).toEqual([2, 2, 2, 2, 2]);
  expect(created.map(graphicRoles)).toEqual([
    ["title", "text"],
    ["title", "subtitle"],
    [],
    ["image", "title", "text"],
    ["quote", "attribution"],
  ]);
  expect(created.map((slide) => [slide.data.title, slide.data.body])).toEqual([
    ["", ""],
    ["", ""],
    ["", ""],
    ["", ""],
    ["", ""],
  ]);
  for (const slide of created) {
    expect(slide.imageId).toBeNull();
    expect(JSON.stringify(slide.data)).not.toContain("Click to add");
    for (const element of Object.values(slide.data.graphic?.elements ?? {})) {
      if (element.kind !== "text") continue;
      const text = (element.paragraphs ?? []).flatMap((paragraph) =>
        paragraph.segments.map((segment) => segment.text),
      ).join("");
      expect(text).toBe("");
    }
  }
  const textImage = created[3];
  expect(Object.values(textImage?.data.graphic?.elements ?? {}).find((element) => element.kind === "image")?.assetId).toBeNull();

  for (const slide of created) {
    await host.locator(`[data-slide-row="${slide.id}"]`).click();
    await expect(host.getByText("Select an object on the slide to edit its properties.")).toBeVisible();
  }
  await host.getByRole("button", { name: "Present", exact: true }).click();
  await expect(host).toHaveURL(/\/host\/\d{6}\?sessionId=/);
});

test("main Content creation focuses the empty title and edits both zones directly on desktop", async ({ browser }) => {
  const host = await registerHost(browser, "graphic-main-create", { viewport: { width: 1600, height: 900 } });
  await createDeckWithSlide(host, "content", "Graphic main creation", { legacyContent: true });
  await host.getByRole("button", { name: "Add slide", exact: true }).click();
  const dialog = host.getByRole("dialog");
  const createdResponse = host.waitForResponse((response) =>
    response.url().includes("decks.addSlide") && response.ok(),
  );
  await dialog.locator("button[data-slide-type='content']").click();
  await createdResponse;
  await expect(dialog).toHaveCount(0);

  const titleInput = host.locator("[data-graphic-stage-text-input^='title-']");
  await expect(titleInput).toBeFocused();
  await expect(titleInput).toHaveValue("");
  const created = (await readDeck(host)).slides.at(-1);
  expect(created?.data.graphic?.schemaVersion).toBe(2);
  expect(Object.keys(created?.data.graphic?.elements ?? {})).toHaveLength(2);
  expect(created?.data.title).toBe("");
  expect(created?.data.body).toBe("");
  expect(JSON.stringify(created?.data)).not.toContain("Click to add");

  const focusedWrites = watchWrites(host);
  await host.waitForTimeout(1200);
  expect(focusedWrites.writes).toEqual([]);
  focusedWrites.stop();

  const titleSaved = waitForSave(host);
  await titleInput.fill("Exact title é和 😀");
  await titleSaved;
  await titleInput.press("Tab");
  const bodyGesture = host.locator("[data-gesture-id^='text-']");
  await expect(bodyGesture).toBeFocused();
  await bodyGesture.press("Enter");
  const bodyInput = host.locator("[data-graphic-stage-text-input^='text-']");
  await expect(bodyInput).toBeFocused();
  const bodySaved = waitForSave(host);
  await bodyInput.fill("First line\nSecond line é和 😀");
  await bodySaved;
  await bodyInput.press("Escape");

  await host.reload();
  const reloaded = (await readDeck(host)).slides.at(-1);
  expect(reloaded?.data.title).toBe("Exact title é和 😀");
  expect(reloaded?.data.body).toBe("First line\nSecond line é和 😀");
});

test("mobile Content creation waits for the first touch before focusing a zone", async ({ browser }) => {
  const host = await registerHost(browser, "graphic-mobile-create", {
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
  });
  await createDeckWithSlide(host, "content", "Graphic mobile creation", { legacyContent: true });
  await host.getByRole("button", { name: "Slides", exact: true }).click();
  await host.getByRole("button", { name: "Add slide", exact: true }).click();
  const dialog = host.getByRole("dialog");
  const created = host.waitForResponse((response) =>
    response.url().includes("decks.addSlide") && response.ok(),
  );
  await dialog.locator("button[data-slide-type='content']").click();
  await created;
  await expect(dialog).toHaveCount(0);
  await expect(host.locator("[data-graphic-stage-text-input]")).toHaveCount(0);
  const invitation = host.locator("[data-graphic-invitation^='title-']");
  await expect(invitation).toBeVisible();
  await invitation.tap();
  await expect(host.locator("[data-graphic-stage-text-input^='title-']")).toBeFocused();
});

test("conversion preview is read-only and undo and redo normalize content duration", async ({ browser }) => {
  const host = await registerHost(browser, "graphic-convert");
  await createDeckWithSlide(host, "content", "Graphic conversion", { legacyContent: true });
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

test("empty invitations open and close without writes and empty layouts present without media requests", async ({ browser }) => {
  const host = await registerHost(browser, "graphic-empty-launch");
  await createDeckWithSlide(host, "content", "Graphic empty launch", { legacyContent: true });
  await expect(host.getByRole("dialog")).toHaveCount(0);
  for (const layout of ["title-subtitle", "text-image", "quote"] as const) {
    await addGraphic(host, layout);
    const slide = (await readDeck(host)).slides.at(-1);
    for (const element of Object.values(slide?.data.graphic?.elements ?? {})) {
      if (element.kind !== "text" || !element.id) continue;
      const invitation = host.locator(`[data-graphic-invitation='${element.id}']`);
      await expect(invitation).toBeVisible();
      const writes = watchWrites(host);
      await invitation.click();
      const input = host.locator(`[data-graphic-stage-text-input='${element.id}']`);
      await expect(input).toBeFocused();
      await expect(input).toHaveValue("");
      await expect(host.locator(`[data-graphic-invitation='${element.id}']`)).toHaveCount(0);
      await input.press("Escape");
      await expect(invitation).toBeVisible();
      await host.getByRole("combobox", { name: "Object to edit" }).selectOption("");
      await host.waitForTimeout(700);
      expect(writes.writes).toEqual([]);
      writes.stop();
    }
  }
  const deck = await readDeck(host);
  const textImage = deck.slides.find((slide) => slide.data.graphic?.originPreset === "text-image");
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

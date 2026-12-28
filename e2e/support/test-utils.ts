import { expect, type Browser, type Locator, type Page } from "@playwright/test";

import { randomUUID } from "node:crypto";
import { PrismaClient } from "@prisma/client";
import {
  contentDataFromGraphic,
  contentGraphic,
  type ContentSlideData,
} from "../../packages/shared/src/index";

// Shared flows for the E2E specs, one helper per user action, so each spec file
// reads as its test case. English UI (default locale) is assumed.

export function uniqueEmail(prefix = "qa"): string {
  return `${prefix}-${Date.now()}-${Math.floor(Math.random() * 1e6)}@example.com`;
}

export async function register(
  page: Page,
  email: string,
  password = "sup3r-secret",
): Promise<void> {
  await page.goto("/register");
  const emailInput = page.getByPlaceholder("Email");
  const passwordInput = page.getByPlaceholder(/Password/);
  await emailInput.pressSequentially(email);
  await passwordInput.pressSequentially(password);
  await expect(emailInput).toHaveValue(email);
  await expect(passwordInput).toHaveValue(password);
  await page.getByRole("button", { name: "Create account", exact: true }).click();
}

export async function login(
  page: Page,
  email: string,
  password: string,
): Promise<void> {
  await page.goto("/login");
  const emailInput = page.getByPlaceholder("Email");
  const passwordInput = page.getByPlaceholder(/Password/);
  await emailInput.pressSequentially(email);
  await passwordInput.pressSequentially(password);
  await expect(emailInput).toHaveValue(email);
  await expect(passwordInput).toHaveValue(password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
}

/** Registers a fresh host account and lands on /presentations. Returns the page.
 *  `contextOptions` lets a spec pin an explicit desktop viewport (e.g. 1440×900
 *  for the host in the touch dnd suite). */
export async function registerHost(
  browser: Browser,
  prefix = "host",
  contextOptions?: Parameters<Browser["newContext"]>[0],
): Promise<Page> {
  const host = await (await browser.newContext(contextOptions)).newPage();
  await register(host, uniqueEmail(prefix));
  await expect(host).toHaveURL(/\/profile$/);
  await host.getByRole("link", { name: "My decks", exact: true }).click();
  await expect(host).toHaveURL(/\/presentations$/);
  return host;
}

async function createDeck(host: Page, title: string): Promise<string> {
  await host.getByPlaceholder("New deck title").fill(title);
  await host.getByRole("button", { name: "Create deck", exact: true }).click();
  await expect(host).toHaveURL(/\/presentations\/[^/]+$/);
  const id = new URL(host.url()).pathname.split("/").pop();
  if (!id) throw new Error("Deck id missing");
  return id;
}

async function seedContentSlide(
  deckId: string,
  data: ContentSlideData,
  imageId: string | null = null,
): Promise<string> {
  const prisma = new PrismaClient();
  try {
    const deck = await prisma.deck.findUniqueOrThrow({
      where: { id: deckId },
      include: { _count: { select: { slides: true } } },
    });
    const slide = await prisma.slide.create({
      data: {
        id: randomUUID(),
        deckId,
        position: deck._count.slides,
        type: "content",
        data,
        imageId,
        timerSeconds: null,
      },
    });
    return slide.id;
  } finally {
    await prisma.$disconnect();
  }
}

async function reloadDeck(host: Page): Promise<void> {
  const read = host.waitForResponse((response) => response.url().includes("decks.get") && response.ok());
  await host.reload();
  await read;
  await expect(host.locator("main")).toBeVisible();
}

async function createLegacyContentSlide(host: Page, deckId: string): Promise<void> {
  const preset = contentGraphic.createGraphicPreset("title", {
    labels: { title: "", subtitle: "" },
    createId: (role) => role,
  });
  const graphic = contentGraphic.convertGraphicV1ToV2(preset);
  await seedContentSlide(deckId, contentDataFromGraphic(graphic));
  await reloadDeck(host);
}

/** On /presentations: creates a deck with one slide of the given type (default data). */
export async function createDeckWithSlide(
  host: Page,
  type: string,
  title = "E2E deck",
  options?: { readonly legacyContent?: boolean },
): Promise<void> {
  const deckId = await createDeck(host, title);
  if (type === "content" && options?.legacyContent) {
    await createLegacyContentSlide(host, deckId);
    return;
  }
  await host.getByRole("button", { name: "Add slide", exact: true }).click();
  // Target the card by its stable data-slide-type (the accessible name is the
  // translated "Add {name} slide", checked separately below).
  const card = host.getByRole("dialog").locator(`button[data-slide-type="${type}"]`);
  await expect(card).toHaveAccessibleName(/^Add .+ slide$/);
  await card.click();
}

export async function addLegacyContentSlide(host: Page): Promise<void> {
  const deckId = new URL(host.url()).pathname.split("/").pop();
  if (!deckId) throw new Error("Deck id missing");
  const preset = contentGraphic.createGraphicPreset("title", {
    labels: { title: "", subtitle: "" },
    createId: (role) => role,
  });
  const graphic = contentGraphic.convertGraphicV1ToV2(preset);
  const slideId = await seedContentSlide(deckId, contentDataFromGraphic(graphic));
  await reloadDeck(host);
  await host.locator(`[data-slide-row="${slideId}"]`).click();
}

export async function addCanonicalContentSlide(host: Page): Promise<void> {
  await host.getByRole("button", { name: "Add slide", exact: true }).click();
  const dialog = host.getByRole("dialog");
  const created = host.waitForResponse((response) =>
    response.url().includes("decks.addSlide") && response.ok(),
  );
  await dialog.locator("button[data-slide-type='content']").click();
  await created;
  await expect(dialog).toHaveCount(0);
}

function graphicSlideData(
  preset: "title" | "text-image" | "quote",
  overrides?: contentGraphic.GraphicPresetLabels,
): ContentSlideData {
  const defaults: contentGraphic.GraphicPresetLabels = preset === "quote"
    ? { quote: "Enter a memorable quote", attribution: "Quote author" }
    : preset === "title"
      ? { title: "Presentation title", subtitle: "Supporting subtitle" }
      : { title: "Presentation title", text: "Write your text here", imageAlt: "Presentation title" };
  const historical = contentGraphic.createGraphicPreset(preset, {
    labels: { ...defaults, ...overrides },
    createId: (role) => `${role}-${randomUUID()}`,
  });
  return contentDataFromGraphic(contentGraphic.convertGraphicV1ToV2(historical));
}

export async function createDeckWithGraphicSlide(
  host: Page,
  preset: "title" | "text-image" | "quote",
  title = "E2E graphic deck",
  labels?: contentGraphic.GraphicPresetLabels,
): Promise<void> {
  const deckId = await createDeck(host, title);
  const slideId = await seedContentSlide(deckId, graphicSlideData(preset, labels));
  await reloadDeck(host);
  await host.locator(`[data-slide-row="${slideId}"]`).click();
}

export async function addGraphicSlide(
  host: Page,
  preset: "title" | "text-image" | "quote",
): Promise<void> {
  const deckId = new URL(host.url()).pathname.split("/").pop();
  if (!deckId) throw new Error("Deck id missing");
  const slideId = await seedContentSlide(deckId, graphicSlideData(preset));
  await reloadDeck(host);
  await host.locator(`[data-slide-row="${slideId}"]`).click();
}

/** On /presentations: creates a deck with one pickanswer slide (default data) and returns. */
export async function createDeckWithQuiz(host: Page, title = "E2E deck"): Promise<void> {
  await createDeckWithSlide(host, "pickanswer", title);
  // The preview panel heading shows the default question (title-less quiz
  // slide); the graphical preview below renders it again in an h1.
  await expect(host.locator("h3").filter({ hasText: "New question" })).toBeVisible();
}

/** On a deck editor: starts a live session, returns the 6-digit PIN. */
export async function startSession(host: Page): Promise<string> {
  await host.getByRole("button", { name: "Present", exact: true }).click();
  await expect(host).toHaveURL(/\/host\/\d{6}\?sessionId=/);
  return new URL(host.url()).pathname.split("/").pop() ?? "";
}

/** Joins a session as a player from /play?pin=…; waits until the join form is
 *  gone (lobby wait, or directly the live slide when joining late). */
export async function joinPlayer(
  browser: Browser,
  pin: string,
  name: string,
): Promise<Page> {
  const player = await (await browser.newContext()).newPage();
  await player.goto(`/play?pin=${pin}`);
  const pinInput = player.getByPlaceholder("6-digit PIN");
  const nameInput = player.getByPlaceholder("Display name");
  await pinInput.pressSequentially(pin);
  await nameInput.pressSequentially(name);
  await expect(pinInput).toHaveValue(pin);
  await expect(nameInput).toHaveValue(name);
  await player.getByRole("button", { name: "Join", exact: true }).click();
  await expect(player.getByPlaceholder("6-digit PIN")).toHaveCount(0);
  return player;
}

/** Stepped mouse drag (dnd-kit PointerSensor activates after 8px of movement;
 *  a single-jump dragTo is flaky with it, so move in steps like a real hand). */
export async function mouseDrag(page: Page, from: Locator, to: Locator): Promise<void> {
  await from.scrollIntoViewIfNeeded();
  await to.scrollIntoViewIfNeeded();
  const fb = await from.boundingBox();
  const tb = await to.boundingBox();
  if (!fb || !tb) throw new Error("drag source/target not visible");
  const sx = fb.x + fb.width / 2;
  const sy = fb.y + fb.height / 2;
  const tx = tb.x + tb.width / 2;
  const ty = tb.y + tb.height / 2;
  await page.mouse.move(sx, sy);
  await page.mouse.down();
  const steps = 12;
  for (let i = 1; i <= steps; i++) {
    await page.mouse.move(sx + ((tx - sx) * i) / steps, sy + ((ty - sy) * i) / steps);
    await page.waitForTimeout(16);
  }
  await page.mouse.up();
}

/** After a dnd-kit drop, the AbstractPointerSensor keeps its document-level
 *  pointer listeners for a short window (~50ms), which can swallow the next
 *  click (e.g. Submit). Wait them out before interacting again. */
export async function settleAfterDrag(page: Page): Promise<void> {
  await page.waitForTimeout(250);
}

/** On a deck editor with a slide selected: set its timer to the max (300s)
 *  and wait for the autosave, so slow drag&drop e2e steps never race the
 *  slide auto-lock. The timer field is the spinbutton labelled "Duration
 *  (seconds)" (English UI); success is proven by the updateSlide mutation
 *  response (autosave fires after the debounce), not by a "Saved" toast. */
export async function setSlideTimerMax(host: Page): Promise<void> {
  const timer = host.getByRole("spinbutton", { name: /Duration/ });
  await Promise.all([
    host.waitForResponse((r) => r.url().includes("decks.updateSlide") && r.ok()),
    timer.fill("300"),
  ]);
  await expect(timer).toHaveValue("300");
}

/** Waits for the autosave of the current slide (debounced updateSlide
 *  mutation) after a field edit. Set the wait up BEFORE the edit. */
export function waitForSlideSaved(host: Page): Promise<unknown> {
  return host.waitForResponse((r) => r.url().includes("decks.updateSlide") && r.ok());
}
//
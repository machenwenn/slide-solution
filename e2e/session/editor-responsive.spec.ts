import { expect, test, type Page } from "@playwright/test";

import { mkdir } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { contentDataFromGraphic, contentGraphic } from "../../packages/shared/src/index.ts";
import { createDeckWithSlide, registerHost } from "../support/test-utils";

const GRID_PROOFS = "test-results/content-graphic-acceptance";

async function addSlideOfType(host: Page, type: string): Promise<void> {
  await host.getByRole("button", { name: "Add slide", exact: true }).click();
  const card = host.getByRole("dialog").locator(`button[data-slide-type="${type}"]`);
  await card.click();
  await expect(host.getByRole("dialog")).toHaveCount(0);
}

interface EditorDeck {
  id: string;
  structureVersion: number;
  slides: Array<{ id: string }>;
}

async function readEditorDeck(host: Page): Promise<EditorDeck> {
  const deckId = new URL(host.url()).pathname.split("/").pop();
  const cookies = await host.context().cookies();
  const cookie = cookies.map((entry) => `${entry.name}=${entry.value}`).join("; ");
  const input = encodeURIComponent(JSON.stringify({ "0": { json: { id: deckId } } }));
  const response = await host.request.get(`/api/trpc/decks.get?batch=1&input=${input}`, {
    headers: { cookie },
  });
  const body = await response.json() as Array<{ result?: { data?: { json?: EditorDeck } } }>;
  const deck = body[0]?.result?.data?.json;
  if (!deck) throw new Error("Deck response missing");
  return deck;
}

async function addSharedGraphic(host: Page): Promise<string> {
  const deck = await readEditorDeck(host);
  const graphic = contentGraphic.createGraphicPreset("title", {
    labels: { title: "Shared title", subtitle: "Shared subtitle" },
    createId: (role) => `shared-${role}`,
  });
  const cookies = await host.context().cookies();
  const cookie = cookies.map((entry) => `${entry.name}=${entry.value}`).join("; ");
  const response = await host.request.post("/api/trpc/decks.addSlide?batch=1", {
    headers: { cookie, "content-type": "application/json" },
    data: {
      "0": {
        json: {
          id: deck.id,
          type: "content",
          data: contentDataFromGraphic(contentGraphic.convertGraphicV1ToV2(graphic)),
          imageId: null,
          structureVersion: deck.structureVersion,
          operationKey: randomUUID(),
        },
      },
    },
  });
  expect(response.ok()).toBeTruthy();
  const created = await readEditorDeck(host);
  const slide = created.slides.at(-1);
  if (!slide) throw new Error("Missing shared graphic");
  return slide.id;
}

// Responsive editor acceptance: the header with the
// undo/redo buttons at 1366×768, 1024×768 and 390×844 (portrait and
// landscape). The deck is created at the default desktop viewport, then the
// page is resized: the title shrinks first on small screens, the identity is
// hidden below md, the Present action stays, and the page never scrolls
// globally (neither vertically nor horizontally) — the workspace scrolls
// internally. Participant touch drag&drop is covered by touch-dnd.spec.ts.

async function noGlobalScroll(page: Page) {
  const metrics = await page.evaluate(() => ({
    docHeight: document.documentElement.scrollHeight,
    docWidth: document.documentElement.scrollWidth,
    winHeight: window.innerHeight,
    winWidth: window.innerWidth,
  }));
  expect(metrics.docHeight).toBeLessThanOrEqual(metrics.winHeight + 1);
  expect(metrics.docWidth).toBeLessThanOrEqual(metrics.winWidth + 1);
}

async function headerActionsVisible(page: Page) {
  await expect(page.getByRole("button", { name: "Undo", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Redo", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Present", exact: true })).toBeVisible();
  await expect(page.locator("#deck-title-input")).toBeVisible();
}

test("1366×768: full header, slides aside, no global scroll", async ({ browser }) => {
  const host = await registerHost(browser, "resp-1366");
  await createDeckWithSlide(host, "content", "Responsive 1366", { legacyContent: true });
  await host.setViewportSize({ width: 1366, height: 768 });
  await headerActionsVisible(host);
  await expect(host.getByRole("button", { name: /^1\. Content$/ })).toBeVisible();
  await noGlobalScroll(host);
});

test("1024×768: header kept, slides in the drawer, no global scroll", async ({ browser }) => {
  const host = await registerHost(browser, "resp-1024");
  await createDeckWithSlide(host, "content", "Responsive 1024", { legacyContent: true });
  await host.setViewportSize({ width: 1024, height: 768 });
  await headerActionsVisible(host);
  // Below 1200px the aside is replaced by the drawer trigger.
  await expect(host.getByRole("button", { name: /^1\. Content$/ })).toHaveCount(0);
  await host.getByRole("button", { name: "Slides", exact: true }).click();
  await expect(host.getByRole("button", { name: /^1\. Content$/ })).toBeVisible();
  // Escape closes the drawer.
  await host.keyboard.press("Escape");
  await expect(host.getByRole("button", { name: /^1\. Content$/ })).toHaveCount(0);
  await noGlobalScroll(host);
});

test("390×844 portrait: title shrinks, identity hidden, actions kept", async ({ browser }) => {
  const host = await registerHost(browser, "resp-390p");
  await createDeckWithSlide(host, "content", "Responsive 390 portrait", { legacyContent: true });
  await host.setViewportSize({ width: 390, height: 844 });
  await headerActionsVisible(host);
  // The identity is hidden below md and the mobile view switcher appears.
  await expect(host.locator("header span.md\\:inline")).toBeHidden();
  await expect(host.getByRole("navigation", { name: "Editor views" })).toBeVisible();
  // The title input shrinks first to make room for the action buttons.
  const titleWidth = await host.locator("#deck-title-input").evaluate((el: HTMLElement) => el.offsetWidth);
  expect(titleWidth).toBeLessThanOrEqual(140);
  await noGlobalScroll(host);
});

test("844×390 landscape: header actions kept, no global scroll", async ({ browser }) => {
  const host = await registerHost(browser, "resp-390l");
  await createDeckWithSlide(host, "content", "Responsive 390 landscape", { legacyContent: true });
  await host.setViewportSize({ width: 844, height: 390 });
  await headerActionsVisible(host);
  await noGlobalScroll(host);
});

test("grid view captures the button, open grid, and restored column", async ({ browser }) => {
  test.setTimeout(120_000);
  await mkdir(GRID_PROOFS, { recursive: true });
  const host = await registerHost(browser, "grid-view-captures", {
    viewport: { width: 1440, height: 900 },
    reducedMotion: "reduce",
  });
  await createDeckWithSlide(host, "content", "Grid view capture deck", { legacyContent: true });
  await addSlideOfType(host, "truefalse");
  await addSlideOfType(host, "content");

  const slideCount = await host.locator("[data-slide-row]:visible").count();
  expect(slideCount).toBeGreaterThan(0);
  const gridButton = host.getByRole("button", { name: "Grid view", exact: true });
  await gridButton.scrollIntoViewIfNeeded();
  await expect(gridButton).toBeVisible();
  await expect(gridButton).toHaveAttribute("aria-expanded", "false");
  await host.evaluate(() => document.fonts.ready.then(() => undefined));
  await host.screenshot({
    path: `${GRID_PROOFS}/grid-view-button.png`,
    animations: "disabled",
  });

  await gridButton.click();
  const overlay = host.locator("[data-grid-overlay]");
  await expect(overlay).toBeVisible();
  await expect(overlay).toHaveCSS("opacity", "1");
  await expect(host.locator("[data-grid-tile]")).toHaveCount(slideCount);
  await expect(host.getByRole("button", { name: "Close grid view", exact: true })).toBeVisible();
  await host.screenshot({
    path: `${GRID_PROOFS}/grid-view-open.png`,
    animations: "disabled",
  });

  await host.getByRole("button", { name: "Close grid view", exact: true }).click();
  await expect(overlay).toHaveCount(0);
  await expect(gridButton).toHaveAttribute("aria-expanded", "false");
  await host.screenshot({
    path: `${GRID_PROOFS}/grid-view-column-restored.png`,
    animations: "disabled",
  });
});

test("grid navigation clears graphic gestures when slides reuse object ids", async ({ browser }) => {
  const host = await registerHost(browser, "graphic-grid-shared-ids", { viewport: { width: 1440, height: 900 } });
  await createDeckWithSlide(host, "content", "Graphic grid shared ids", { legacyContent: true });
  await expect(host.getByRole("dialog")).toHaveCount(0);
  const firstId = await addSharedGraphic(host);
  const secondId = await addSharedGraphic(host);
  await host.reload();
  await host.locator(`[data-slide-row='${firstId}']`).click();
  const gesture = host.locator("[data-gesture-id='shared-title']");
  await expect(gesture).toBeVisible();
  await gesture.click();
  await expect(host.locator("[data-resize-handle='e']")).toHaveCount(1);

  await host.getByRole("button", { name: "Grid view", exact: true }).click();
  const overlay = host.locator("[data-grid-overlay]");
  await expect(overlay).toBeVisible();
  await host.locator(`[data-grid-tile='${secondId}']`).click();
  await expect(overlay).toHaveCount(0);
  await expect(host.locator(`[data-slide-row='${secondId}']`)).toHaveAttribute("aria-current", "true");
  await expect(host.locator("[data-resize-handle]")).toHaveCount(0);
  await expect(host.getByRole("combobox", { name: "Object to edit" })).toHaveValue("");
  expect(await host.evaluate(() => document.activeElement?.hasAttribute("data-gesture-id"))).toBe(false);
});

import { expect, test, type Page } from "@playwright/test";

import { createDeckWithSlide, registerHost } from "../support/test-utils";

// Recette responsive (spec commit 8, §9-10): the editor header with the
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
  await createDeckWithSlide(host, "content", "Responsive 1366");
  await host.setViewportSize({ width: 1366, height: 768 });
  await headerActionsVisible(host);
  await expect(host.getByRole("button", { name: /^1\. Content$/ })).toBeVisible();
  await noGlobalScroll(host);
});

test("1024×768: header kept, slides in the drawer, no global scroll", async ({ browser }) => {
  const host = await registerHost(browser, "resp-1024");
  await createDeckWithSlide(host, "content", "Responsive 1024");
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
  await createDeckWithSlide(host, "content", "Responsive 390 portrait");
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
  await createDeckWithSlide(host, "content", "Responsive 390 landscape");
  await host.setViewportSize({ width: 844, height: 390 });
  await headerActionsVisible(host);
  await noGlobalScroll(host);
});

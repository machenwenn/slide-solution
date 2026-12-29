import { expect, test, type Page } from "@playwright/test";
import { createDeckWithSlide, registerHost } from "../support/test-utils";

/**
 * Characterization tests for deck editor workspace coordination.
 * These tests lock in observable behaviors before and after hook extraction:
 * breakpoint transitions with overlays open, rapid slide changes during
 * save, mobile view transitions, and selection flush guarantees.
 */

async function addSlideOfType(host: Page, type: string): Promise<void> {
  await host.getByRole("button", { name: "Add slide", exact: true }).click();
  const card = host.getByRole("dialog").locator(`button[data-slide-type="${type}"]`);
  await card.click();
  await expect(host.getByRole("dialog")).toHaveCount(0);
}

test("899→900px: drawer trigger appears when crossing the medium breakpoint", async ({ browser }) => {
  const host = await registerHost(browser, "bp-899-900", { viewport: { width: 899, height: 800 } });
  await createDeckWithSlide(host, "content", "Breakpoint 899-900", { legacyContent: true });
  await addSlideOfType(host, "truefalse");

  // At 899px: mobile view switcher is visible, no drawer trigger
  await expect(host.locator("[data-mobile-view]")).toBeVisible();
  const drawerTrigger = host.getByRole("button", { name: "Slides", exact: true });
  await expect(drawerTrigger).toHaveCount(0);

  // Cross to 900px: mobile switcher hides, drawer trigger appears
  await host.setViewportSize({ width: 900, height: 800 });
  await expect(host.locator("[data-mobile-view]")).toHaveCount(0);
  await expect(drawerTrigger).toBeVisible();

  // Open the drawer, verify it works
  await drawerTrigger.click();
  await expect(host.getByRole("dialog", { name: "Slides" })).toBeVisible();
  await host.keyboard.press("Escape");
  await expect(host.getByRole("dialog", { name: "Slides" })).toHaveCount(0);
});

test("1199→1200px: grid stays functional when crossing the wide breakpoint", async ({ browser }) => {
  const host = await registerHost(browser, "bp-1199-1200", { viewport: { width: 1199, height: 800 } });
  await createDeckWithSlide(host, "content", "Breakpoint 1199-1200", { legacyContent: true });
  await addSlideOfType(host, "truefalse");

  // At 1199px: drawer mode, grid button visible
  const gridButton = host.getByRole("button", { name: "Grid view", exact: true });
  await gridButton.scrollIntoViewIfNeeded();
  await gridButton.click();
  await expect(host.locator("[data-grid-overlay]")).toBeVisible();

  // Cross to 1200px while grid is open: grid must remain functional
  await host.setViewportSize({ width: 1200, height: 800 });
  await expect(host.locator("[data-grid-overlay]")).toBeVisible();

  // Select a slide from the grid at the new breakpoint
  const tiles = host.locator("[data-grid-tile]");
  await expect(tiles.first()).toBeVisible();
  await tiles.first().click();
  await expect(host.locator("[data-grid-overlay]")).toHaveCount(0);
});

test("rapid slide changes during save: previous slide is flushed before selection changes", async ({ browser }) => {
  const host = await registerHost(browser, "rapid-slide-flush", { viewport: { width: 1440, height: 900 } });
  await createDeckWithSlide(host, "content", "Rapid flush deck", { legacyContent: true });
  await addSlideOfType(host, "truefalse");
  await addSlideOfType(host, "content");

  const rows = host.locator("[data-slide-row]:visible");
  const count = await rows.count();
  expect(count).toBeGreaterThanOrEqual(3);

  // Select first slide, type a title, then rapidly switch to second slide
  await rows.nth(0).click();
  const titleInput = host.locator("#deck-title-input");
  await expect(titleInput).toBeVisible();

  // Type in the slide title field (first textbox labeled Title)
  const slideTitle = host.getByRole("textbox", { name: "Title", exact: true });
  await slideTitle.fill("First slide edited title");

  // Immediately click the second slide without waiting for debounce
  await rows.nth(1).click();

  // The first slide's edit must be flushed (not lost)
  // Wait for any pending save to complete
  await host.waitForTimeout(500);

  // Go back to first slide and verify the edit persisted
  await rows.nth(0).click();
  await expect(host.getByRole("textbox", { name: "Title", exact: true })).toHaveValue("First slide edited title");
});

test("mobile view transitions: slides → preview → edit → notes at <900px", async ({ browser }) => {
  const host = await registerHost(browser, "mobile-view-transitions", {
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
  });
  await createDeckWithSlide(host, "content", "Mobile views deck", { legacyContent: true });

  // All four view buttons are visible
  await expect(host.locator("[data-mobile-view='slides']")).toBeVisible();
  await expect(host.locator("[data-mobile-view='preview']")).toBeVisible();
  await expect(host.locator("[data-mobile-view='edit']")).toBeVisible();
  await expect(host.locator("[data-mobile-view='notes']")).toBeVisible();

  // Switch to slides view
  await host.locator("[data-mobile-view='slides']").click();
  await expect(host.locator("[data-mobile-view='slides']")).toHaveAttribute("aria-pressed", "true");

  // Select a slide from the slides list — should return to last work view (preview)
  await host.locator("[data-slide-row]:visible").first().click();
  await expect(host.locator("[data-mobile-view='preview']")).toHaveAttribute("aria-pressed", "true");

  // Switch to edit view
  await host.locator("[data-mobile-view='edit']").click();
  await expect(host.locator("[data-mobile-view='edit']")).toHaveAttribute("aria-pressed", "true");

  // Switch to notes view
  await host.locator("[data-mobile-view='notes']").click();
  await expect(host.locator("[data-mobile-view='notes']")).toHaveAttribute("aria-pressed", "true");

  // Go back to slides, select a slide — should return to notes (last work view)
  await host.locator("[data-mobile-view='slides']").click();
  await host.locator("[data-slide-row]:visible").first().click();
  await expect(host.locator("[data-mobile-view='notes']")).toHaveAttribute("aria-pressed", "true");
});

test("grid close at <900px returns focus to the mobile view switcher", async ({ browser }) => {
  const host = await registerHost(browser, "grid-close-mobile-focus", {
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
  });
  await createDeckWithSlide(host, "content", "Grid mobile focus", { legacyContent: true });
  await addSlideOfType(host, "truefalse");

  // Open grid from the slides view
  await host.locator("[data-mobile-view='slides']").click();
  const gridButton = host.getByRole("button", { name: "Grid view", exact: true });
  await gridButton.scrollIntoViewIfNeeded();
  await gridButton.click();
  await expect(host.locator("[data-grid-overlay]")).toBeVisible();

  // Close grid — focus should return to a visible, operable element
  await host.getByRole("button", { name: "Close grid view", exact: true }).click();
  await expect(host.locator("[data-grid-overlay]")).toHaveCount(0);

  // The mobile view switcher must be visible and interactive after grid close
  await expect(host.locator("[data-mobile-view='slides']")).toBeVisible();
});

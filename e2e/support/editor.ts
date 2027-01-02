import { expect, type Page } from "@playwright/test";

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

/** Waits for the autosave of a slide (debounced updateSlide mutation) after
a field edit. Set the wait up BEFORE the edit. When slideId is provided,
only responses whose batched request targets that slide match — a response
for another slide or for speaker notes never resolves this wait. */
export function waitForSlideSaved(host: Page, slideId?: string): Promise<unknown> {
  return host.waitForResponse((r) => {
    if (!r.url().includes("decks.updateSlide") || !r.ok()) return false;
    if (!slideId) return true;
    try {
      const body = r.request().postDataJSON() as Record<string, { json?: { slideId?: string } }>;
      return Object.values(body).some((entry) => entry?.json?.slideId === slideId);
    } catch {
      return false;
    }
  });
}

/** Maps graphic plan coordinates (1600×900 space) to browser screen
 *  coordinates using the rendered viewport bounding box. Returns the
 *  screen point plus the X/Y scale factors for converting deltas. */
export async function planPoint(host: Page, x: number, y: number) {
  const plan = await host.locator("[data-graphic-viewport='true']:visible").first().boundingBox();
  if (!plan) throw new Error("Graphic plan missing");
  return {
    x: plan.x + (x * plan.width) / 1600,
    y: plan.y + (y * plan.height) / 900,
    scaleX: plan.width / 1600,
    scaleY: plan.height / 900,
  };
}

export async function clickSlideAction(
  host: Page,
  action: "Up" | "Down" | "Delete",
  index = 0,
): Promise<void> {
  await host.locator("[data-slide-actions]:visible").nth(index).click();
  const menu = host.locator("[data-slide-actions-menu]:visible");
  await menu.getByRole("menuitem", { name: action, exact: true }).click();
  await expect(menu).toHaveCount(0);
}

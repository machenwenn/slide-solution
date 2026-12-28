import type { Locator, Page } from "@playwright/test";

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

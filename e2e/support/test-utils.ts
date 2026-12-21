import { expect, type Browser, type Page } from "@playwright/test";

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
  await page.getByPlaceholder("Email").fill(email);
  await page.getByPlaceholder(/Password/).fill(password);
  await page.getByRole("button", { name: "Create account", exact: true }).click();
}

export async function login(
  page: Page,
  email: string,
  password: string,
): Promise<void> {
  await page.goto("/login");
  await page.getByPlaceholder("Email").fill(email);
  await page.getByPlaceholder(/Password/).fill(password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
}

/** Registers a fresh host account and lands on /decks. Returns the page. */
export async function registerHost(browser: Browser, prefix = "host"): Promise<Page> {
  const host = await (await browser.newContext()).newPage();
  await register(host, uniqueEmail(prefix));
  await expect(host).toHaveURL(/\/profile$/);
  await host.getByRole("link", { name: "My decks", exact: true }).click();
  await expect(host).toHaveURL(/\/decks$/);
  return host;
}

/** On /decks: creates a deck with one slide of the given type (default data). */
export async function createDeckWithSlide(
  host: Page,
  type: string,
  title = "E2E deck",
): Promise<void> {
  await host.getByPlaceholder("New deck title").fill(title);
  await host.getByRole("button", { name: "Create deck", exact: true }).click();
  await expect(host).toHaveURL(/\/decks\/[^/]+$/);
  await host.getByRole("button", { name: "Add slide", exact: true }).click();
  await host
    .getByRole("dialog")
    .getByRole("button", { name: `Add ${type} slide`, exact: true })
    .click();
}

/** On /decks: creates a deck with one pickanswer slide (default data) and returns. */
export async function createDeckWithQuiz(host: Page, title = "E2E deck"): Promise<void> {
  await createDeckWithSlide(host, "pickanswer", title);
  await expect(host.locator("p").filter({ hasText: "New question" })).toBeVisible();
}

/** On a deck editor: starts a live session, returns the 6-digit PIN. */
export async function startSession(host: Page): Promise<string> {
  await host.getByRole("button", { name: "Start live session", exact: true }).click();
  await expect(host).toHaveURL(/\/host\/\d{6}$/);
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
  await player.getByPlaceholder("6-digit PIN").fill(pin);
  await player.getByPlaceholder("Display name").fill(name);
  await player.getByRole("button", { name: "Join", exact: true }).click();
  await expect(player.getByPlaceholder("6-digit PIN")).toHaveCount(0);
  return player;
}

// TODO(re-enable when dnd e2e is reliable)
// /** Stepped mouse drag (dnd-kit PointerSensor activates after 8px of movement;
//  *  a single-jump dragTo is flaky with it, so move in steps like a real hand). */
// export async function mouseDrag(page: Page, from: Locator, to: Locator): Promise<void> {
//   await from.scrollIntoViewIfNeeded();
//   await to.scrollIntoViewIfNeeded();
//   const fb = await from.boundingBox();
//   const tb = await to.boundingBox();
//   if (!fb || !tb) throw new Error("drag source/target not visible");
//   const sx = fb.x + fb.width / 2;
//   const sy = fb.y + fb.height / 2;
//   const tx = tb.x + tb.width / 2;
//   const ty = tb.y + tb.height / 2;
//   await page.mouse.move(sx, sy);
//   await page.mouse.down();
//   const steps = 12;
//   for (let i = 1; i <= steps; i++) {
//     await page.mouse.move(sx + ((tx - sx) * i) / steps, sy + ((ty - sy) * i) / steps);
//     await page.waitForTimeout(16);
//   }
//   await page.mouse.up();
// }
//
// TODO(re-enable when dnd e2e is reliable)
// /** On a deck editor with a slide selected: set its timer to the max (300s)
//  *  and save, so slow drag&drop e2e steps never race the slide auto-lock. */
// export async function setSlideTimerMax(host: Page): Promise<void> {
//   await host.getByLabel(/Timer/).fill("300");
//   await host.getByRole("button", { name: "Save slide", exact: true }).click();
//   await expect(host.getByText("Saved")).toBeVisible();
// }
//
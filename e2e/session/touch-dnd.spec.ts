// TODO(re-enable when dnd e2e is reliable): real touch drag&drop specs (CDP touch events).
// import { expect, test, type Browser, type Locator, type Page } from "@playwright/test";
// import { createDeckWithSlide, registerHost, startSession, setSlideTimerMax } from "../support/test-utils";
//
// // Real touch drag&drop for matchpairs / correctorder (dnd-kit TouchSensor).
// // This spec runs ONLY on the mobile projects (android = Pixel 7, ios = iPhone
// // 13 — see playwright.config.ts). The drag is driven by raw CDP touch events
// // (touchStart -> hold past the 120ms activation delay -> touchMove... ->
// // touchEnd), i.e. the genuine touch gesture path, not simulated clicks.
//
// /** Player page in a touch-enabled mobile context. */
// async function joinTouchPlayer(browser: Browser, pin: string) {
//   const context = await browser.newContext({
//     hasTouch: true,
//     isMobile: true,
//     viewport: { width: 390, height: 844 },
//   });
//   const player = await context.newPage();
//   await player.goto(`/play?pin=${pin}`);
//   await player.getByPlaceholder("6-digit PIN").fill(pin);
//   await player.getByPlaceholder("Display name").fill("Touch Player");
//   await player.getByRole("button", { name: "Join", exact: true }).click();
//   await expect(player.getByPlaceholder("6-digit PIN")).toHaveCount(0);
//   return player;
// }
//
// /** True touch drag: press, hold (activates the sensor), move in steps, release. */
// async function touchDrag(page: Page, from: Locator, to: Locator): Promise<void> {
//   await from.scrollIntoViewIfNeeded();
//   await to.scrollIntoViewIfNeeded();
//   const fb = await from.boundingBox();
//   const tb = await to.boundingBox();
//   if (!fb || !tb) throw new Error("drag source/target not visible");
//   const sx = fb.x + fb.width / 2;
//   const sy = fb.y + fb.height / 2;
//   const tx = tb.x + tb.width / 2;
//   const ty = tb.y + tb.height / 2;
//   const cdp = await page.context().newCDPSession(page);
//   await cdp.send("Input.dispatchTouchEvent", {
//     type: "touchStart",
//     touchPoints: [{ x: Math.round(sx), y: Math.round(sy), id: 1 }],
//   });
//   await page.waitForTimeout(200); // hold > TouchSensor delay (120ms) → drag activates
//   const steps = 16;
//   for (let i = 1; i <= steps; i++) {
//     await cdp.send("Input.dispatchTouchEvent", {
//       type: "touchMove",
//       touchPoints: [
//         {
//           x: Math.round(sx + ((tx - sx) * i) / steps),
//           y: Math.round(sy + ((ty - sy) * i) / steps),
//           id: 1,
//         },
//       ],
//     });
//     await page.waitForTimeout(20);
//   }
//   await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
// }
//
// /** Quick flick: press and move immediately (no hold) — must scroll, not drag. */
// async function quickFlick(page: Page, from: Locator, dy: number): Promise<void> {
//   await from.scrollIntoViewIfNeeded();
//   const fb = await from.boundingBox();
//   if (!fb) throw new Error("flick source not visible");
//   const sx = fb.x + fb.width / 2;
//   const sy = fb.y + fb.height / 2;
//   const cdp = await page.context().newCDPSession(page);
//   await cdp.send("Input.dispatchTouchEvent", {
//     type: "touchStart",
//     touchPoints: [{ x: Math.round(sx), y: Math.round(sy), id: 1 }],
//   });
//   for (let i = 1; i <= 5; i++) {
//     await cdp.send("Input.dispatchTouchEvent", {
//       type: "touchMove",
//       touchPoints: [{ x: Math.round(sx), y: Math.round(sy + (dy * i) / 5), id: 1 }],
//     });
//     await page.waitForTimeout(10);
//   }
//   await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
// }
//
//
// /** Reveal + advance to the leaderboard and require a POSITIVE score — proves
//  *  the submitted payload (not just the visual placement) was correct. */
// async function expectPositiveScore(host: Page, player: Page): Promise<void> {
//   await host.getByRole("button", { name: "Reveal", exact: true }).click();
//   await host.getByRole("button", { name: "Next", exact: true }).click();
//   await expect(player.getByRole("heading", { name: "Leaderboard" })).toBeVisible();
//   const row = player.locator("li").filter({ hasText: "Touch Player" });
//   await expect(row.getByTestId("leaderboard-score")).toHaveText(/^[1-9]\d*$/);
// }
//
// test("correctorder: real touch drag reorders statements, then submit works", async ({ browser }) => {
//   const host = await registerHost(browser, "cot");
//   await createDeckWithSlide(host, "correctorder", "CO touch deck");
//   await setSlideTimerMax(host);
//   const pin = await startSession(host);
//   const player = await joinTouchPlayer(browser, pin);
//
//   await host.getByRole("button", { name: "Start", exact: true }).click();
//   await expect(
//     player.locator("p").filter({ hasText: "Put these in the correct order" }),
//   ).toBeVisible();
//
//   const items = player.locator("ol li");
//   await expect(items).toHaveCount(2);
//   const firstText = (await items.first().textContent()) ?? "";
//   if (firstText.includes("Statement 2")) {
//     // drag "Statement 2" (first) below "Statement 1" via a real touch gesture
//     await touchDrag(player, items.nth(0), items.nth(1));
//   }
//   await expect(player.locator("ol li").first()).toContainText("Statement 1");
//
//   await player.getByRole("button", { name: "Submit", exact: true }).click();
//   await expect(player.getByText(/Answer submitted\./)).toBeVisible();
//   await expectPositiveScore(host, player);
// });
//
// test("matchpairs: real touch drag places each answer on its prompt", async ({ browser }) => {
//   const host = await registerHost(browser, "mpt");
//   await createDeckWithSlide(host, "matchpairs", "MP touch deck");
//   await setSlideTimerMax(host);
//   const pin = await startSession(host);
//   const player = await joinTouchPlayer(browser, pin);
//
//   await host.getByRole("button", { name: "Start", exact: true }).click();
//   await expect(
//     player.getByRole("heading", { name: "Match each answer to the right prompt" }),
//   ).toBeVisible();
//
//   await touchDrag(
//     player,
//     player.locator("li", { hasText: "Answer 1" }),
//     player.locator("li", { hasText: "Prompt 1" }),
//   );
//   await touchDrag(
//     player,
//     player.locator("li", { hasText: "Answer 2" }),
//     player.locator("li", { hasText: "Prompt 2" }),
//   );
//   // both prompts now show their placed answer
//   await expect(player.locator("li", { hasText: "Prompt 1" })).toContainText("Answer 1");
//   await expect(player.locator("li", { hasText: "Prompt 2" })).toContainText("Answer 2");
//
//   await player.getByRole("button", { name: "Submit", exact: true }).click();
//   await expect(player.getByText(/Answer submitted\./)).toBeVisible();
//   await expectPositiveScore(host, player);
// });
//
// test("touch: a quick swipe scrolls the page instead of starting a drag", async ({ browser }) => {
//   const host = await registerHost(browser, "cof");
//   await createDeckWithSlide(host, "correctorder", "CO flick deck");
//   await setSlideTimerMax(host);
//   const pin = await startSession(host);
//   const player = await joinTouchPlayer(browser, pin);
//
//   await host.getByRole("button", { name: "Start", exact: true }).click();
//   await expect(
//     player.locator("p").filter({ hasText: "Put these in the correct order" }),
//   ).toBeVisible();
//
//   const items = player.locator("ol li");
//   await expect(items).toHaveCount(2);
//   const before = (await items.first().textContent()) ?? "";
//   // flick on the question text (not the drag handle): must not start a drag
//   await quickFlick(player, player.locator("p").filter({ hasText: "correct order" }).first(), 140);
//   const after = (await items.first().textContent()) ?? "";
//   expect(after).toEqual(before); // order unchanged: no accidental drag on swipe
// });
//
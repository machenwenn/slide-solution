import { expect, test } from "@playwright/test";

import {
  createDeckWithQuiz,
  joinPlayer,
  registerHost,
  startSession,
} from "../support/test-utils";

// UI/UX rules E2E: slide timer min 5s in the editor, the 4-color quiz option
// palette (yellow/blue/green/red) on all four surfaces (deck preview, host,
// projector, player), and the countdown bar on the projector.
// The 2..4 quiz option bound is enforced server-side and in the editor
// buttons (unit-tested in packages/shared/src/slides.test.ts).

test("timer min 5, option colors on 4 surfaces, projector countdown bar", async ({ browser }) => {
  const host = await registerHost(browser, "ux");
  await createDeckWithQuiz(host, "UX deck");

  // --- Deck editor: timer input enforces min=5; preview option boxes are colored ---
  const timer = host.getByRole("spinbutton", { name: /Duration/ });
  const save = host.getByRole("button", { name: "Save slide" });
  await expect(timer).toHaveValue("10");
  await expect(host.getByText(/whole number from 5 to 300/)).toBeVisible();
  for (const value of ["", "4", "5.5", "301"]) {
    await timer.fill(value);
    await expect(save).toBeDisabled();
  }
  for (const value of ["5", "300", "10"]) {
    await timer.fill(value);
    await expect(save).toBeEnabled();
  }
  const previewOpt1 = host.locator("li").filter({ hasText: "Option 1" });
  const previewOpt2 = host.locator("li").filter({ hasText: "Option 2" });
  await expect(previewOpt1).toHaveClass(/border-yellow-500/);
  await expect(previewOpt2).toHaveClass(/border-blue-500/);

  // --- Start a session, player joins ---
  const pin = await startSession(host);
  const player = await joinPlayer(browser, pin, "UX Player");

  const projector = await (await browser.newContext()).newPage();
  await projector.goto(`/s/${pin}`);

  // --- Host starts: pickanswer slide with default 10s timer goes live ---
  await host.getByRole("button", { name: "Start", exact: true }).click();
  await expect(player.locator("p").filter({ hasText: "New question" })).toBeVisible();

  // --- Player: option buttons use the palette ---
  await expect(player.getByRole("button", { name: "Option 1", exact: true })).toHaveClass(/border-yellow-500/);
  await expect(player.getByRole("button", { name: "Option 2", exact: true })).toHaveClass(/border-blue-500/);

  // --- Host console: option list uses the palette ---
  await expect(host.locator("li").filter({ hasText: "Option 1" })).toHaveClass(/border-yellow-500/);
  await expect(host.locator("li").filter({ hasText: "Option 2" })).toHaveClass(/border-blue-500/);

  // --- Projector: option boxes colored + countdown bar shrinking ---
  await expect(projector.locator("div", { hasText: /^Option 1$/ })).toHaveClass(/border-yellow-500/);
  const bar = projector.getByRole("progressbar");
  await expect(bar).toBeVisible();
  await expect(bar).toHaveAttribute("aria-valuemax", "10");
  const remaining = Number(await bar.getAttribute("aria-valuenow"));
  expect(remaining).toBeGreaterThanOrEqual(0);
  expect(remaining).toBeLessThanOrEqual(10);
});

test("pickanswer reveal stays reachable after all players answered (auto-lock)", async ({ browser }) => {
  // Regression: the engine auto-locks a pickanswer slide once every connected player
  // has answered; the host Reveal button must still be offered in "locked"
  // (the state machine accepts reveal from show and locked).
  const host = await registerHost(browser, "ux2");
  await createDeckWithQuiz(host, "Reveal deck");
  const pin = await startSession(host);

  const p1 = await joinPlayer(browser, pin, "Player One");
  const p2 = await joinPlayer(browser, pin, "Player Two");

  await host.getByRole("button", { name: "Start", exact: true }).click();
  await p1.locator("p").filter({ hasText: "New question" }).waitFor();
  await p1.getByRole("button", { name: "Option 1", exact: true }).click();
  await p2.getByRole("button", { name: "Option 2", exact: true }).click();
  // Both answered -> the slide auto-locks; the Reveal button must still be there.
  await expect(host.getByRole("button", { name: "Reveal", exact: true })).toBeVisible();
  await host.getByRole("button", { name: "Reveal", exact: true }).click();
  // Reveal phase: the player sees the per-option vote counts and the correct
  // option is marked. (self.score only refreshes on the next state broadcast,
  // so the score is asserted on the leaderboard in happy-path instead.)
  await expect(p1.getByText("1 vote").first()).toBeVisible();
  await expect(p1.getByText("Option 1 ✓")).toBeVisible();
});

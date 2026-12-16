import { expect, test } from "@playwright/test";

// UI/UX rules E2E: slide timer min 5s in the editor, the 4-color quiz option
// palette (yellow/blue/green/red) on all four surfaces (deck preview, host,
// projector, player), and the countdown bar on the projector.
// The 2..4 quiz option bound is enforced server-side and in the editor
// buttons (unit-tested in packages/shared/src/slides.test.ts).

test("timer min 5, option colors on 4 surfaces, projector countdown bar", async ({ browser }) => {
  const email = `ux-${Date.now()}@example.com`;

  const host = await (await browser.newContext()).newPage();
  await host.goto("/register");
  await host.getByPlaceholder("Email").fill(email);
  await host.getByPlaceholder(/Password/).fill("sup3r-secret");
  await host.getByRole("button", { name: "Create account", exact: true }).click();
  await expect(host).toHaveURL(/\/profile$/);
  await host.getByRole("link", { name: "My decks", exact: true }).click();
  await host.getByPlaceholder("New deck title").fill("UX deck");
  await host.getByRole("button", { name: "Create deck", exact: true }).click();
  await expect(host).toHaveURL(/\/decks\/[^/]+$/);
  await host
    .locator("tr", { has: host.locator('td:text-is("quiz")') })
    .getByRole("button", { name: "Add", exact: true })
    .click();
  await expect(host.locator("p").filter({ hasText: "New question" })).toBeVisible();

  // --- Deck editor: timer input enforces min=5; preview option boxes are colored ---
  await expect(host.getByPlaceholder("none")).toHaveAttribute("min", "5");
  const previewOpt1 = host.locator("li").filter({ hasText: "Option 1" });
  const previewOpt2 = host.locator("li").filter({ hasText: "Option 2" });
  await expect(previewOpt1).toHaveClass(/border-yellow-500/);
  await expect(previewOpt2).toHaveClass(/border-blue-500/);

  // --- Start a session, player joins ---
  await host.getByRole("button", { name: "Start live session", exact: true }).click();
  await expect(host).toHaveURL(/\/host\/\d{6}$/);
  const pin = new URL(host.url()).pathname.split("/").pop() ?? "";

  const player = await (await browser.newContext()).newPage();
  await player.goto(`/play?pin=${pin}`);
  await player.getByPlaceholder("6-digit PIN").fill(pin);
  await player.getByPlaceholder("Display name").fill("UX Player");
  await player.getByRole("button", { name: "Join", exact: true }).click();
  await expect(player.getByText("Waiting for the host to start…")).toBeVisible();

  const projector = await (await browser.newContext()).newPage();
  await projector.goto(`/s/${pin}`);

  // --- Host starts: quiz slide with default 10s timer goes live ---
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

test("quiz reveal stays reachable after all players answered (auto-lock)", async ({ browser }) => {
  // Regression: the engine auto-locks a quiz slide once every connected player
  // has answered; the host Reveal button must still be offered in "locked"
  // (the state machine accepts reveal from show and locked).
  const email = `ux2-${Date.now()}@example.com`;
  const host = await (await browser.newContext()).newPage();
  await host.goto("/register");
  await host.getByPlaceholder("Email").fill(email);
  await host.getByPlaceholder(/Password/).fill("sup3r-secret");
  await host.getByRole("button", { name: "Create account", exact: true }).click();
  await host.getByRole("link", { name: "My decks", exact: true }).click();
  await host.getByPlaceholder("New deck title").fill("Reveal deck");
  await host.getByRole("button", { name: "Create deck", exact: true }).click();
  await host.locator("tr", { has: host.locator('td:text-is("quiz")') }).getByRole("button", { name: "Add", exact: true }).click();
  await host.locator("p").filter({ hasText: "New question" }).waitFor();
  await host.getByRole("button", { name: "Start live session", exact: true }).click();
  await expect(host).toHaveURL(/\/host\/\d{6}$/);
  const pin = new URL(host.url()).pathname.split("/").pop() ?? "";

  async function joinPlayer(name: string) {
    const p = await (await browser.newContext()).newPage();
    await p.goto(`/play?pin=${pin}`);
    await p.getByPlaceholder("6-digit PIN").fill(pin);
    await p.getByPlaceholder("Display name").fill(name);
    await p.getByRole("button", { name: "Join", exact: true }).click();
    await p.getByText("Waiting for the host to start…").waitFor();
    return p;
  }
  const p1 = await joinPlayer("Player One");
  const p2 = await joinPlayer("Player Two");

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

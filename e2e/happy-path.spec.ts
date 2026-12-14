import { expect, test } from "@playwright/test";

// Full happy path (English UI, default locale): host registers, builds a deck
// with a quiz slide, launches a session; a player joins by PIN and answers;
// the projector shows QR + live state; the host ends the session.
// lifecycle.spec.ts (rejoin after reload, host kick, late join) comes next.

test("host + player + projector full session flow", async ({ browser }) => {
  const email = `host-${Date.now()}@example.com`;
  const password = "sup3r-secret";

  // --- Host: register (auto-login → /profile), then go to decks ---
  const hostContext = await browser.newContext();
  const host = await hostContext.newPage();
  await host.goto("/register");
  await host.getByPlaceholder("Email").fill(email);
  await host.getByPlaceholder(/Password/).fill(password);
  await host.getByRole("button", { name: "Create account", exact: true }).click();
  await expect(host).toHaveURL(/\/profile$/);
  await host.getByRole("link", { name: "My decks", exact: true }).click();
  await expect(host).toHaveURL(/\/decks$/);

  // --- Host: create a deck, add a quiz slide ---
  await host.getByPlaceholder("New deck title").fill("E2E deck");
  await host.getByRole("button", { name: "Create deck", exact: true }).click();
  await expect(host).toHaveURL(/\/decks\/[^/]+$/);
  await host
    .locator("tr", { has: host.locator('td:text-is("quiz")') })
    .getByRole("button", { name: "Add", exact: true })
    .click();
  await expect(host.locator("p").filter({ hasText: "New question" })).toBeVisible();

  // --- Host: start a live session, get the PIN from the URL ---
  await host.getByRole("button", { name: "Start live session", exact: true }).click();
  await expect(host).toHaveURL(/\/host\/\d{6}$/);
  const pin = new URL(host.url()).pathname.split("/").pop() ?? "";
  await expect(
    host.getByRole("heading", { name: `Host console — PIN ${pin}` }),
  ).toBeVisible();

  // --- Player: join by PIN + pseudo ---
  const playerContext = await browser.newContext();
  const player = await playerContext.newPage();
  await player.goto(`/play?pin=${pin}`);
  await player.getByPlaceholder("6-digit PIN").fill(pin);
  await player.getByPlaceholder("Display name").fill("E2E Player");
  await player.getByRole("button", { name: "Join", exact: true }).click();
  await expect(player.getByText("Waiting for the host to start…")).toBeVisible();

  // --- Projector: QR code + live lobby state ---
  const projectorContext = await browser.newContext();
  const projector = await projectorContext.newPage();
  await projector.goto(`/s/${pin}`);
  await expect(projector.locator("svg").first()).toBeVisible();
  await expect(projector.getByText("Join at")).toBeVisible();

  // --- Host: start; the player sees the question ---
  await host.getByRole("button", { name: "Start", exact: true }).click();
  await expect(player.getByText("New question")).toBeVisible();
  await expect(projector.getByText("New question")).toBeVisible();

  // --- Player: answers the first option (the correct one by default) ---
  // With a sole participant the answer auto-locks the slide, so the player
  // sees "Answers are closed." rather than the transient "Answer submitted."
  await player.getByRole("button", { name: "Option 1", exact: true }).click();
  await expect(player.getByText(/Answer submitted\.|Answers are closed\./)).toBeVisible();

  // --- Host: next → the leaderboard auto-inserted after the quiz shows the score ---
  await host.getByRole("button", { name: "Next", exact: true }).click();
  await expect(player.getByRole("heading", { name: "Leaderboard" })).toBeVisible();
  await expect(player.locator("li").filter({ hasText: "E2E Player" })).toContainText(/[1-9]/);

  // --- Host: end; both sides show the ended state ---
  await host.getByRole("button", { name: "End now", exact: true }).click();
  await expect(host.getByText("Session ended.")).toBeVisible();
  await expect(player.getByText("Thanks for playing!")).toBeVisible();

  await hostContext.close();
  await playerContext.close();
  await projectorContext.close();
});

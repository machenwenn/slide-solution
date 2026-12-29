import { expect, test } from "@playwright/test";

import { createDeckWithQuiz, joinPlayer, registerHost, startSession } from "../support/test-utils";

// Full happy path (English UI, default locale): host registers, builds a deck
// with a pickanswer slide, launches a session; a player joins by PIN and answers;
// the projector shows QR + live state; the host ends the session.
// Rejoin and late-join live in lifecycle.spec.ts.

test("host + player + projector full session flow", async ({ browser }) => {
  // --- Host: register (auto-login → /profile), create deck + pickanswer slide ---
  const host = await registerHost(browser);
  await createDeckWithQuiz(host);

  // --- Host: start a live session, get the PIN from the URL ---
  const pin = await startSession(host);
  await expect(
    host.getByRole("heading", { name: `Host console — PIN ${pin}` }),
  ).toBeVisible();

  // --- Player: join by PIN + pseudo ---
  const player = await joinPlayer(browser, pin, "E2E Player");

  // --- Projector: QR code + live lobby state ---
  const projectorContext = await browser.newContext();
  const projector = await projectorContext.newPage();
  await projector.goto(`/s/${pin}`);
  await expect(projector.locator("svg").first()).toBeVisible();
  await expect(projector.getByText("Join at")).toBeVisible();

  // --- Host: start; the player and projector see the question ---
  await host.getByRole("button", { name: "Start", exact: true }).click();
  await expect(player.locator("p").filter({ hasText: "New question" })).toBeVisible();
  await expect(projector.getByText("New question")).toBeVisible();

  // --- Player: answers the first option (the correct one by default) ---
  // With a sole participant the answer auto-locks the slide, so the player
  // sees "Answers are closed." rather than the transient "Answer submitted."
  await player.getByRole("button", { name: "Option 1", exact: true }).click();
  await expect(player.getByText(/Answer submitted\.|Answers are closed\./)).toBeVisible();

  // --- Host: next → the leaderboard auto-inserted after the pickanswer shows the score ---
  await host.getByRole("button", { name: "Next", exact: true }).click();
  await expect(player.getByRole("heading", { name: "Leaderboard" })).toBeVisible();
  const row = player.locator("li").filter({ hasText: "E2E Player" });
  await expect(row.getByTestId("leaderboard-score")).toHaveText(/^[1-9]\d*$/);

  // --- Host: end; both sides show the ended state ---
  host.once("dialog", (dialog) => void dialog.accept());
  await host.getByRole("button", { name: "End now", exact: true }).click();
  await expect(host.getByText("Session ended.")).toBeVisible();
  await expect(player.getByText("Thanks for playing!")).toBeVisible();

  await projectorContext.close();
});

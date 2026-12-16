import { expect, test } from "@playwright/test";

import { createDeckWithQuiz, joinPlayer, registerHost, startSession } from "../support/test-utils";

// Session lifecycle E2E: the reconnect path (rejoin after reload via the
// reconnectToken in localStorage — ADR 0006), host:kick, and late join.

test("player rejoin after reload restores the same identity", async ({ browser }) => {
  const host = await registerHost(browser, "life");
  await createDeckWithQuiz(host);
  const pin = await startSession(host);
  const player = await joinPlayer(browser, pin, "Rejoin Player");

  await host.getByRole("button", { name: "Start", exact: true }).click();
  await expect(player.locator("p").filter({ hasText: "New question" })).toBeVisible();
  await player.getByRole("button", { name: "Option 1", exact: true }).click();
  await expect(player.getByText(/Answer submitted\.|Answers are closed\./)).toBeVisible();

  // Reload the page: the reconnectToken in localStorage rejoins automatically
  // (no PIN/pseudo form), with the same pseudo and answered state.
  await player.reload();
  await expect(player.getByText("playing as Rejoin Player")).toBeVisible();
  await expect(player.getByPlaceholder("6-digit PIN")).toHaveCount(0);
});

test("host kick shows the kicked message; a later reload rejoins", async ({ browser }) => {
  const host = await registerHost(browser, "life");
  await createDeckWithQuiz(host);
  const pin = await startSession(host);
  const player = await joinPlayer(browser, pin, "Kicked Player");

  await host.getByRole("button", { name: "Start", exact: true }).click();
  await expect(player.locator("p").filter({ hasText: "New question" })).toBeVisible();

  await host.getByRole("button", { name: "Kick", exact: true }).click();
  await expect(player.getByText("You were removed from the session by the host.")).toBeVisible();

  // The kick is a mark, not a deletion: rejoining with the same token clears
  // it and restores the participant (same pseudo, roster intact).
  await player.reload();
  await expect(player.getByText("playing as Kicked Player")).toBeVisible();
});

test("late join during a running slide can still answer", async ({ browser }) => {
  const host = await registerHost(browser, "life");
  await createDeckWithQuiz(host);
  const pin = await startSession(host);

  // Host starts BEFORE any player joined.
  await host.getByRole("button", { name: "Start", exact: true }).click();
  await expect(host.getByText(/Phase: show/)).toBeVisible();

  // A player joining mid-slide lands directly on the question and can answer.
  const player = await joinPlayer(browser, pin, "Late Player");
  await expect(player.locator("p").filter({ hasText: "New question" })).toBeVisible();
  await player.getByRole("button", { name: "Option 2", exact: true }).click();
  await expect(player.getByText(/Answer submitted\.|Answers are closed\./)).toBeVisible();
});

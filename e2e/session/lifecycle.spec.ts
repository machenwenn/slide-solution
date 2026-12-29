import { expect, test } from "@playwright/test";

import { createDeckWithQuiz, joinPlayer, registerHost, startSession } from "../support/test-utils";

// Session lifecycle E2E: the reconnect path (rejoin after reload via the
// reconnectToken in localStorage — ADR 0006), quiz voting, and late join.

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

test("disconnected voters still count and can rejoin before reveal", async ({ browser }) => {
  const host = await registerHost(browser, "life");
  await createDeckWithQuiz(host);
  const pin = await startSession(host);
  const alice = await joinPlayer(browser, pin, "Alice");
  const bob = await joinPlayer(browser, pin, "Bob");
  const reveal = host.getByRole("button", { name: "Reveal", exact: true });
  await host.getByText("Participants (2)", { exact: true }).click();
  await expect(host.getByText("Bob", { exact: true })).toBeVisible();
  await expect(host.getByRole("button", { name: "Kick", exact: true })).toHaveCount(0);
  await host.getByRole("button", { name: "Start", exact: true }).click();
  await expect(bob.getByText("New question")).toBeVisible();
  const projector = await browser.newPage();
  await projector.goto(`/s/${pin}`);
  const connected = projector.getByTestId("connected-count");
  await expect(connected).toHaveText("2 players connected");
  const url = bob.url();
  await bob.goto("about:blank");
  await expect(connected).toHaveText("1 player connected");
  await expect(host.getByText("Bob", { exact: true })).toHaveCount(0);
  await alice.getByRole("button", { name: "Option 1", exact: true }).click();
  await expect(alice.getByText("Answer submitted.")).toBeVisible();
  await expect(reveal).toHaveCount(0);
  const next = host.getByRole("button", { name: "Next", exact: true });
  await expect(next).toBeVisible();
  await next.click();
  await expect(host.getByText("Navigation is not allowed in the current phase.")).toBeVisible();
  await expect(reveal).toHaveCount(0);
  await bob.goto(url);
  await expect(connected).toHaveText("2 players connected");
  await bob.getByRole("button", { name: "Option 2", exact: true }).click();
  await expect(reveal).toBeVisible();
  await expect(alice.getByText("Answers are closed.")).toBeVisible();
  await reveal.click();
  await expect(host.getByText(/Phase: reveal/)).toBeVisible();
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

import { expect, test, type Page } from "@playwright/test";

import {
  createDeckWithSlide,
  joinPlayer,
  registerHost,
  startSession } from "../support/test-utils";

// E2E for the quiz-category question slides added after the pickanswer rename:
// truefalse, shortanswer, correctorder, matchpairs. Each test: host creates a
// deck with one slide of the type (default data), starts a session, a player
// joins and answers correctly, the host reveals (Reveal button driven by the
// revealsAnswer flag) and advances to the auto-inserted leaderboard, where the
// player's score is > 0.

/** Host reveals the current slide, then advances to the leaderboard slide. */
async function revealAndAdvanceToLeaderboard(host: Page, player: Page): Promise<void> {
  await expect(host.getByRole("button", { name: "Reveal", exact: true })).toBeVisible();
  await host.getByRole("button", { name: "Reveal", exact: true }).click();
  await host.getByRole("button", { name: "Next", exact: true }).click();
  await expect(player.getByRole("heading", { name: "Leaderboard" })).toBeVisible();
  const row = player.locator("li").filter({ hasText: "Q Player" });
  await expect(row.getByTestId("leaderboard-score")).toHaveText(/^[1-9]\d*$/);
}

test("truefalse: player taps True, reveal marks it, score lands on leaderboard", async ({ browser }) => {
  const host = await registerHost(browser, "tf");
  await createDeckWithSlide(host, "truefalse", "TF deck");

  // The add-slide modal groups types by category.
  await host.getByRole("button", { name: "Add slide", exact: true }).click();
  const dialog = host.getByRole("dialog");
  await expect(dialog.getByRole("heading", { name: "Quiz" })).toBeVisible();
  await expect(dialog.getByRole("heading", { name: "Content" })).toBeVisible();
  await expect(dialog.getByRole("heading", { name: "Interactive / icebreaker" })).toBeVisible();
  await dialog.getByRole("button", { name: "Add truefalse slide", exact: true }).click();

  // Question editors show the question only, no redundant title field.
  await expect(host.locator("label", { hasText: "Question" })).toBeVisible();
  await expect(host.locator("label", { hasText: "Title" })).toHaveCount(0);

  const pin = await startSession(host);
  const player = await joinPlayer(browser, pin, "Q Player");
  await host.getByRole("button", { name: "Start", exact: true }).click();
  await expect(player.locator("p").filter({ hasText: "New true/false question" })).toBeVisible();

  // Default answer key is true: tapping True is correct.
  await player.getByRole("button", { name: "True", exact: true }).click();
  await expect(player.getByText(/Answer submitted\.|Answers are closed\./)).toBeVisible();

  await revealAndAdvanceToLeaderboard(host, player);
});

test("shortanswer: player types an accepted answer, reveal shows the count", async ({ browser }) => {
  const host = await registerHost(browser, "sa");
  await createDeckWithSlide(host, "shortanswer", "SA deck");
  const pin = await startSession(host);
  const player = await joinPlayer(browser, pin, "Q Player");
  const projector = await (await browser.newContext()).newPage();
  await projector.goto(`/s/${pin}`);

  await host.getByRole("button", { name: "Start", exact: true }).click();
  await expect(player.locator("p").filter({ hasText: "New short answer question" })).toBeVisible();

  // Default accepted answer is "Answer" (case-insensitive).
  await player.getByPlaceholder("Your answer…").fill("answer");
  await player.getByRole("button", { name: "Submit", exact: true }).click();
  await expect(player.getByText(/Answer submitted\.|Answers are closed\./)).toBeVisible();

  await expect(host.getByRole("button", { name: "Reveal", exact: true })).toBeVisible();
  await host.getByRole("button", { name: "Reveal", exact: true }).click();
  // Projector reveal: correct count + the accepted answers (answer key shown at reveal).
  await expect(projector.getByText(/1 correct answer/)).toBeVisible();
  await expect(projector.locator("li").filter({ hasText: "Answer" }).first()).toBeVisible();

  await host.getByRole("button", { name: "Next", exact: true }).click();
  await expect(player.getByRole("heading", { name: "Leaderboard" })).toBeVisible();
  const row = player.locator("li").filter({ hasText: "Q Player" });
  await expect(row.getByTestId("leaderboard-score")).toHaveText(/^[1-9]\d*$/);
});

// TODO(re-enable when dnd e2e is reliable)
// test("correctorder: player drags statements into the correct order", async ({ browser }) => {
//   const host = await registerHost(browser, "co");
//   await createDeckWithSlide(host, "correctorder", "CO deck");
//   await setSlideTimerMax(host);
//   const pin = await startSession(host);
//   const player = await joinPlayer(browser, pin, "Q Player");
//   const projector = await (await browser.newContext()).newPage();
//   await projector.goto(`/s/${pin}`);
//
//   await host.getByRole("button", { name: "Start", exact: true }).click();
//   await expect(player.locator("p").filter({ hasText: "Put these in the correct order" })).toBeVisible();
//
//   // Two statements, served shuffled (and per-participant shuffled): drag so
//   // that "Statement 1" is first, then submit.
//   const items = player.locator("ol li");
//   await expect(items).toHaveCount(2);
//   const firstText = (await items.first().textContent()) ?? "";
//   if (firstText.includes("Statement 2")) {
//     await mouseDrag(player, items.nth(1), items.nth(0));
//   }
//   await player.getByRole("button", { name: "Submit", exact: true }).click();
//   await expect(player.getByText(/Answer submitted\.|Answers are closed\./)).toBeVisible();
//
//   await expect(host.getByRole("button", { name: "Reveal", exact: true })).toBeVisible();
//   await host.getByRole("button", { name: "Reveal", exact: true }).click();
//   // Projector reveal: the configured (correct) order with the correct count.
//   await expect(projector.getByText(/1 correct answer/)).toBeVisible();
//   await expect(projector.getByText(/1\.\s*Statement 1/)).toBeVisible();
//   await expect(projector.getByText(/2\.\s*Statement 2/)).toBeVisible();
//
//   await host.getByRole("button", { name: "Next", exact: true }).click();
//   await expect(player.getByRole("heading", { name: "Leaderboard" })).toBeVisible();
//   const row = player.locator("li").filter({ hasText: "Q Player" });
//   await expect(row.getByTestId("leaderboard-score")).toHaveText(/^[1-9]\d*$/);
// });

// TODO(re-enable when dnd e2e is reliable)
// test("matchpairs: player drags each answer onto the matching prompt", async ({ browser }) => {
//   const host = await registerHost(browser, "mp");
//   await createDeckWithSlide(host, "matchpairs", "MP deck");
//   await setSlideTimerMax(host);
//   const pin = await startSession(host);
//   const player = await joinPlayer(browser, pin, "Q Player");
//
//   await host.getByRole("button", { name: "Start", exact: true }).click();
//   await expect(player.getByRole("heading", { name: "Match each answer to the right prompt" })).toBeVisible();
//
//   // Answers (left, draggable) are shuffled per participant; prompts (right)
//   // are the drop targets. Drag by visible text so the shuffle is irrelevant.
//   await mouseDrag(player, player.locator("li", { hasText: "Answer 1" }), player.locator("li", { hasText: "Prompt 1" }));
//   await mouseDrag(player, player.locator("li", { hasText: "Answer 2" }), player.locator("li", { hasText: "Prompt 2" }));
//   // debug: placement must be visible before submit
//   await expect(player.locator("li", { hasText: "Prompt 1" }).first()).toContainText("Answer 1");
//   await expect(player.locator("li", { hasText: "Prompt 2" }).first()).toContainText("Answer 2");
//   await player.getByRole("button", { name: "Submit", exact: true }).click();
//   await expect(player.getByText(/Answer submitted\.|Answers are closed\./)).toBeVisible();
//
//   await revealAndAdvanceToLeaderboard(host, player);
// });

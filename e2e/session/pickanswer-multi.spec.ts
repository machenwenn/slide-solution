import { expect, test } from "@playwright/test";

import {
  createDeckWithQuiz,
  createDeckWithSlide,
  joinPlayer,
  registerHost,
  setSlideTimerMax,
  startSession,
} from "../support/test-utils";

// Pick Answer multi-correct (spec lot 12): editor checkboxes (>= 1 required),
// player multi-select + Submit with a non-revealing hint, strict scoring
// (full match scores, partial scores 0), correct answers masked until reveal.
// The single-correct mode keeps its one-tap behavior (regression check).

test("editor: at least one correct option required, multi-correct persists after reload", async ({
  browser,
}) => {
  const host = await registerHost(browser, "multiedit");
  await createDeckWithSlide(host, "pickanswer", "Multi editor deck");
  const cb1 = host.getByRole("checkbox", { name: "Mark option 1 as correct" });
  const cb2 = host.getByRole("checkbox", { name: "Mark option 2 as correct" });
  // Default data has option 1 correct; unchecking it makes the draft invalid:
  // no write is sent and the save indicator flags the problem.
  await expect(cb1).toBeChecked();
  await cb1.uncheck();
  await expect(
    host.getByRole("button", { name: "Some fields need attention", exact: true }),
  ).toBeVisible();
  // Check both options -> the autosave persists (updateSlide response).
  await Promise.all([
    host.waitForResponse((r) => r.url().includes("decks.updateSlide") && r.ok()),
    (async () => {
      await cb1.check();
      await cb2.check();
    })(),
  ]);
  await host.reload();
  await expect(host.getByRole("checkbox", { name: "Mark option 1 as correct" })).toBeChecked();
  await expect(host.getByRole("checkbox", { name: "Mark option 2 as correct" })).toBeChecked();
});

test("multi-correct play: hint shown, answers masked until reveal, strict scoring", async ({
  browser,
}) => {
  const host = await registerHost(browser, "multiplay");
  await createDeckWithSlide(host, "pickanswer", "Multi play deck");
  await setSlideTimerMax(host);
  // Both options correct; the autosave persists the change.
  await Promise.all([
    host.waitForResponse((r) => r.url().includes("decks.updateSlide") && r.ok()),
    host.getByRole("checkbox", { name: "Mark option 2 as correct" }).check(),
  ]);
  const pin = await startSession(host);
  const alice = await joinPlayer(browser, pin, "Alice");
  const bob = await joinPlayer(browser, pin, "Bob");
  await host.getByRole("button", { name: "Start", exact: true }).click();
  await expect(alice.getByText("New question")).toBeVisible();

  // Multi-select mode: localized hint, no correct answer disclosed, no
  // immediate submit on a single tap.
  await expect(alice.getByText("Several answers may be correct.")).toBeVisible();
  await expect(alice.getByRole("button", { name: "Submit", exact: true })).toBeDisabled();

  const projector = await (await browser.newContext()).newPage();
  await projector.goto(`/s/${pin}`);
  await expect(projector.getByText("New question")).toBeVisible();
  // Masked before reveal: no check mark anywhere on the projector.
  await expect(projector.getByText("✓")).toHaveCount(0);

  // Alice picks BOTH correct options -> full match. Bob picks only one -> partial.
  await alice.getByRole("button", { name: "Option 1", exact: true }).click();
  await alice.getByRole("button", { name: "Option 2", exact: true }).click();
  await alice.getByRole("button", { name: "Submit", exact: true }).click();
  await expect(alice.getByText("Answer submitted.")).toBeVisible();
  await bob.getByRole("button", { name: "Option 1", exact: true }).click();
  await bob.getByRole("button", { name: "Submit", exact: true }).click();
  // Bob is the last to answer -> the slide auto-locks on his submission.
  await expect(bob.getByText(/Answer submitted\.|Answers are closed\./)).toBeVisible();

  // All participants answered -> auto-lock; host reveals.
  await host.getByRole("button", { name: "Reveal", exact: true }).click();
  // Reveal marks EVERY correct option on the projector.
  await expect(projector.getByText("✓")).toHaveCount(2);

  // Strict scoring: Alice (full) > 0, Bob (partial) = 0 on the leaderboard.
  await host.getByRole("button", { name: "Next", exact: true }).click();
  await expect(alice.getByRole("heading", { name: "Leaderboard" })).toBeVisible();
  const aliceRow = alice.locator("li").filter({ hasText: "Alice" });
  await expect(aliceRow.getByTestId("leaderboard-score")).toHaveText(/^[1-9]\d*$/);
  const bobRow = alice.locator("li").filter({ hasText: "Bob" });
  await expect(bobRow.getByTestId("leaderboard-score")).toHaveText("0");
});

test("single-correct mode unchanged: no multi hint, no Submit, one-tap answer", async ({
  browser,
}) => {
  const host = await registerHost(browser, "singleplay");
  await createDeckWithQuiz(host, "Single deck");
  await setSlideTimerMax(host);
  const pin = await startSession(host);
  const player = await joinPlayer(browser, pin, "Solo");
  await host.getByRole("button", { name: "Start", exact: true }).click();
  await expect(player.getByText("New question")).toBeVisible();
  await expect(player.getByText("Several answers may be correct.")).toHaveCount(0);
  await expect(player.getByRole("button", { name: "Submit", exact: true })).toHaveCount(0);
  await player.getByRole("button", { name: "Option 1", exact: true }).click();
  // Sole participant -> auto-lock; either transient message is accepted.
  await expect(player.getByText(/Answer submitted\.|Answers are closed\./)).toBeVisible();
});

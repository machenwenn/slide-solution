import { expect, test } from "@playwright/test";

import { createDeckWithQuiz, joinPlayer, registerHost, setSlideTimerMax, startSession } from "../support/test-utils";

// Projector full-screen composition (spec lot 10): after the lobby the two top
// header bars (QR + link, connected count) are gone; chrome lives in corners —
// TL answers + connected, TR compact timer, BL QR + domain + /play + PIN (plain
// text, no https://), BR reactions with totals. The page fills 100dvh without a
// scrollbar.

test("projector live phase: corner layout, no top headers, no page scrollbar", async ({ browser }) => {
  const host = await registerHost(browser, "proj");
  await createDeckWithQuiz(host, "Layout deck");
  // Long timer so the corner assertions never race the auto-lock.
  await setSlideTimerMax(host);
  const pin = await startSession(host);
  // The lobby is full-screen too: fills 100dvh with no page scrollbar.
  const projector = await (await browser.newContext()).newPage();
  await projector.goto(`/s/${pin}`);
  await expect(projector.getByText("Join at")).toBeVisible();
  const lobbyNoScroll = await projector.evaluate(
    () => document.documentElement.scrollHeight <= window.innerHeight + 1,
  );
  expect(lobbyNoScroll).toBe(true);
  const player = await joinPlayer(browser, pin, "P1");
  // Leave the lobby: the first slide goes live.
  await host.getByRole("button", { name: "Start", exact: true }).click();
  await expect(player.getByText("New question")).toBeVisible();
  await expect(projector.getByText("New question")).toBeVisible();

  // No header chrome post-lobby.
  await expect(projector.locator("header")).toHaveCount(0);
  // Fills the viewport without a scrollbar.
  const noScroll = await projector.evaluate(
    () => document.documentElement.scrollHeight <= window.innerHeight + 1,
  );
  expect(noScroll).toBe(true);

  // TL: connected count.
  await expect(projector.getByTestId("connected-count")).toHaveText("1 player connected");
  // TR: compact timer while the slide runs.
  await expect(projector.getByTestId("projector-timer")).toBeVisible();
  // BL: QR code + plain-text join info (no protocol shown) + separated PIN.
  await expect(projector.getByTestId("projector-qr")).toBeVisible();
  await expect(projector.getByTestId("projector-pin")).toHaveText(pin);
  await expect(projector.getByText(/\/play$/)).toBeVisible();
  await expect(projector.getByText(/https?:\/\//)).toHaveCount(0);
  // BR: reaction strip with one emoji per reaction type (incl. 🥳 party), no
  // totals at launch.
  const strip = projector.getByTestId("projector-reactions");
  await expect(strip).toBeVisible();
  await expect(strip.locator('[role="img"]')).toHaveCount(6);
  await expect(strip.getByText(/^[0-9]+$/)).toHaveCount(0);

  // TL: answered count appears once the player has submitted. With a sole
  // participant the answer auto-locks the slide, so the player may see
  // "Answers are closed." instead of the transient "Answer submitted.".
  await player.getByRole("button", { name: "Option 1", exact: true }).click();
  await expect(player.getByText(/Answer submitted\.|Answers are closed\./)).toBeVisible();
  await expect(projector.getByText("Answers received: 1")).toBeVisible();

  // BR: a player reaction animates and increments the projector total.
  await player.getByRole("button", { name: "Thumbs up", exact: true }).click();
  await expect(strip.getByText("1")).toBeVisible();
});

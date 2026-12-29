import { expect, test } from "@playwright/test";

import {
  createDeckWithGraphicSlide,
  createDeckWithQuiz,
  registerHost,
  startSession,
} from "../support/test-utils";

// Host console navigation: back links to the presentations list
// and to the profile, also in error states. The links are plain navigation —
// they must never end the running session.

test("host console header links to presentations and profile without ending the session", async ({
  browser,
}) => {
  const host = await registerHost(browser, "hostnav");
  await createDeckWithQuiz(host, "Nav deck");
  await startSession(host);
  const hostUrl = host.url();

  // Header: back arrow to /presentations + profile link in the user header.
  const header = host.locator("header");
  await expect(header.getByRole("link", { name: "Back to my decks" })).toHaveAttribute(
    "href",
    "/presentations",
  );
  await expect(header.getByRole("link", { name: "My profile" })).toHaveAttribute("href", "/profile");

  // Following the back link must not end the session: coming back to the
  // host console still works.
  await header.getByRole("link", { name: "Back to my decks" }).click();
  await expect(host).toHaveURL(/\/presentations$/);
  await host.goto(hostUrl);
  await expect(host.getByRole("heading", { name: /PIN|Session/i }).first()).toBeVisible();
  await expect(host).toHaveURL(hostUrl);
});

test("host console sends one hello per connection and none after successful commands", async ({
  browser,
}) => {
  const host = await registerHost(browser, "hostnav-hello");
  const helloFrames: string[] = [];
  host.on("websocket", (socket) => {
    socket.on("framesent", (event) => {
      const payload = String(event.payload);
      if (payload.includes('"host:hello"')) helloFrames.push(payload);
    });
  });
  await createDeckWithGraphicSlide(host, "title", "Hello deck");
  await startSession(host);
  await expect(host.getByRole("button", { name: "Start", exact: true })).toBeEnabled();
  await host.getByRole("button", { name: "Start", exact: true }).click();
  await expect(host.getByRole("button", { name: "Next", exact: true })).toBeEnabled();
  await host.getByRole("button", { name: "Next", exact: true }).click();
  await expect(host.getByText(/Phase: leaderboard/)).toBeVisible();
  await expect(host.getByRole("button", { name: "End session", exact: true })).toBeEnabled();
  expect(helloFrames).toHaveLength(1);
});

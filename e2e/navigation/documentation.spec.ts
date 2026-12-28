import { expect, test } from "@playwright/test";

import {
  createDeckWithSlide,
  joinPlayer,
  register,
  registerHost,
  startSession,
  uniqueEmail,
} from "../support/test-utils";

// Documentation page + site footer: public /documentation lists
// every slide type, the footer links to it on public/account pages only —
// never in the editor, host console, projector or player.

// Slide type ids are the stable wire/DB contract (SLIDE_TYPES in shared).
const TYPE_IDS = [
  "pickanswer",
  "truefalse",
  "correctorder",
  "matchpairs",
  "shortanswer",
  "poll",
  "wordcloud",
  "opentext",
  "content",
  "spinner",
  "leaderboard",
];

test("anonymous /documentation lists every slide type with anchors and footer", async ({ page }) => {
  const response = await page.goto("/documentation");
  expect(response?.status()).toBe(200);
  await expect(page.getByRole("heading", { name: "Documentation", level: 1 })).toBeVisible();
  const nav = page.getByRole("navigation", { name: "Slide types" });
  await expect(nav.getByRole("link")).toHaveCount(TYPE_IDS.length);
  for (const type of TYPE_IDS) {
    await expect(page.locator(`#doc-${type}`)).toBeVisible();
  }
  // Anchor navigation is keyboard-usable plain links.
  await nav.getByRole("link").first().click();
  await expect(page).toHaveURL(/#doc-/);
  // Footer with the documentation link is present on the documentation page.
  const footer = page.getByTestId("site-footer");
  await expect(footer).toBeVisible();
  await expect(footer.getByRole("link", { name: "Documentation" })).toHaveAttribute(
    "href",
    "/documentation",
  );
});

test("footer with documentation link on public and account pages", async ({ page }) => {
  for (const path of ["/", "/login", "/register"]) {
    await page.goto(path);
    await expect(page.getByTestId("site-footer")).toBeVisible();
  }
  // Account pages need a session.
  await register(page, uniqueEmail("footer"));
  await expect(page).toHaveURL(/\/profile$/);
  for (const path of ["/profile", "/settings", "/presentations"]) {
    await page.goto(path);
    await expect(page.getByTestId("site-footer")).toBeVisible();
  }
});

test("no footer in the player, editor, host console or projector", async ({ browser }) => {
  // Player: anonymous join form is enough to render /play.
  const anon = await (await browser.newContext()).newPage();
  await anon.goto("/play");
  await expect(anon.getByTestId("site-footer")).toHaveCount(0);
  await anon.close();

  // Host surfaces: deck editor, host console and projector of a live session.
  const host = await registerHost(browser, "nofooter");
  await createDeckWithSlide(host, "pickanswer", "Footer-free deck");
  // Editor page (/presentations/[id]).
  await expect(host.getByTestId("site-footer")).toHaveCount(0);
  const pin = await startSession(host);
  // Host console.
  await expect(host.getByTestId("site-footer")).toHaveCount(0);
  // Projector.
  await host.goto(`/s/${pin}`);
  await expect(host.getByTestId("site-footer")).toHaveCount(0);
  // Player of a joined participant.
  const player = await joinPlayer(browser, pin, "NoFooter");
  await expect(player.getByTestId("site-footer")).toHaveCount(0);
});

test("documentation page is responsive on mobile: all sections, no horizontal scroll", async ({
  browser,
}) => {
  const ctx = await browser.newContext({ viewport: { width: 375, height: 812 } });
  const page = await ctx.newPage();
  await page.goto("/documentation");
  await expect(page.getByRole("heading", { name: "Documentation", level: 1 })).toBeVisible();
  await expect(page.locator('[id^="doc-"]')).toHaveCount(11);
  const noHScroll = await page.evaluate(
    () => document.documentElement.scrollWidth <= window.innerWidth + 1,
  );
  expect(noHScroll).toBe(true);
});

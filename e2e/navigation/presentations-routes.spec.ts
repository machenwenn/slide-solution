import { expect, test } from "@playwright/test";

import { register, registerHost, uniqueEmail } from "../support/test-utils";

// /decks was renamed /presentations (same ids, cosmetic). Old URLs redirect,
// access control is unchanged, and a deck created with an empty title gets a
// localized default name numbered per user.

test("old /decks URL redirects to /presentations, then to /login when anonymous", async ({ page }) => {
  await page.goto("/decks");
  await expect(page).toHaveURL(/\/login/); // /decks -> /presentations -> /login (no session)
});

test("old /decks/<id> redirects to /presentations/<id>; other user gets 404", async ({ browser }) => {
  const host = await registerHost(browser, "rt");
  // Create a deck with an EMPTY title -> localized default "Presentation #1".
  await host.getByRole("button", { name: "Create deck", exact: true }).click();
  await expect(host).toHaveURL(/\/presentations\/[^/]+$/);
  const id = new URL(host.url()).pathname.split("/").pop() ?? "";
  // Tab title shows the presentation name + brand; editor shows the default name.
  await expect(host).toHaveTitle(/Presentation #1/);
  await expect(host).toHaveURL(new RegExp(`/presentations/${id}$`));

  // Old URL with the same id redirects to the new route.
  await host.goto(`/decks/${id}`);
  await expect(host).toHaveURL(new RegExp(`/presentations/${id}$`));

  // Another account cannot open it: the editor shows the not-found error
  // (server refuses decks.get for non-owners) and never the deck content.
  const other = await (await browser.newContext()).newPage();
  await register(other, uniqueEmail("other"));
  await other.goto(`/presentations/${id}`);
  await expect(other.getByRole("link", { name: "Back to my decks" })).toBeVisible();
  await expect(other.getByText("Presentation #1")).toHaveCount(0);

  // The list shows the default name.
  await host.goto("/presentations");
  await expect(host.getByRole("link", { name: /Presentation #1/ })).toBeVisible();
});

test("presentations page fits a mobile viewport (no horizontal scroll)", async ({ browser }) => {
  const host = await registerHost(browser, "pres", { viewport: { width: 390, height: 844 } });
  await expect(host).toHaveURL(/\/presentations$/);
  const noHScroll = await host.evaluate(
    () => document.documentElement.scrollWidth <= window.innerWidth + 1,
  );
  expect(noHScroll).toBe(true);
});

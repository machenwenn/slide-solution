import { expect, test } from "@playwright/test";

import { register, uniqueEmail } from "../support/test-utils";

// Public header dropdown: on mobile (md breakpoint and below) all header
// actions collapse into a burger dropdown at the right of the header.
// On desktop the actions stay inline and no burger is shown.

const MOBILE = { viewport: { width: 390, height: 844 } };

test("mobile, anonymous home: sign in / create account inside the dropdown", async ({
  browser,
}) => {
  const ctx = await browser.newContext(MOBILE);
  const page = await ctx.newPage();
  await page.goto("/");
  const header = page.locator("header");
  await expect(header.getByRole("link", { name: "Sign in" })).toHaveCount(0);
  await header.getByRole("button", { name: "Menu", exact: true }).click();
  await expect(header.getByRole("link", { name: "Sign in" })).toBeVisible();
  await expect(header.getByRole("link", { name: "Create an account" })).toBeVisible();
  await header.getByRole("link", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/login/);
});

test("desktop header unchanged: inline actions, no burger", async ({ page }) => {
  await register(page, uniqueEmail("desk"));
  await expect(page).toHaveURL(/\/profile$/);
  const header = page.locator("header");
  await expect(header.getByRole("button", { name: "Menu", exact: true })).toHaveCount(0);
  await expect(header.getByRole("link", { name: "My profile" })).toBeVisible();
  await expect(header.getByRole("link", { name: "Settings" })).toBeVisible();
});

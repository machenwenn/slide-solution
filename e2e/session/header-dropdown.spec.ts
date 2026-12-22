import { expect, test } from "@playwright/test";

import { createDeckWithQuiz, register, registerHost, uniqueEmail } from "../support/test-utils";

// Responsive header dropdown: on mobile (md breakpoint and below) all header
// actions collapse into a burger dropdown at the right of the header — the
// page-level action ("Present") stays on the header, outside the dropdown.
// On desktop the actions stay inline and no burger is shown.

const MOBILE = { viewport: { width: 390, height: 844 } };

test("mobile, logged in: account actions in the dropdown, Present stays on the header", async ({
  browser,
}) => {
  const host = await registerHost(browser, "hdr", MOBILE);
  await createDeckWithQuiz(host, "Header deck");
  const header = host.locator("header");
  // Page-level action outside the dropdown.
  await expect(header.getByRole("button", { name: "Present", exact: true })).toBeVisible();
  // Account actions hidden until the menu opens.
  await expect(header.getByRole("link", { name: "My profile" })).toHaveCount(0);
  await expect(header.getByRole("link", { name: "Settings" })).toHaveCount(0);
  const menu = header.getByRole("button", { name: "Menu", exact: true });
  await expect(menu).toBeVisible();
  await menu.click();
  await expect(menu).toHaveAttribute("aria-expanded", "true");
  await expect(header.getByRole("link", { name: "My profile" })).toBeVisible();
  await expect(header.getByRole("link", { name: "Settings" })).toBeVisible();
  // Escape closes the dropdown.
  await host.keyboard.press("Escape");
  await expect(header.getByRole("link", { name: "My profile" })).toHaveCount(0);
  // Re-open and navigate through the menu.
  await menu.click();
  await header.getByRole("link", { name: "My profile" }).click();
  await expect(host).toHaveURL(/\/profile$/);
});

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

test("presentations page fits a mobile viewport (no horizontal scroll)", async ({ browser }) => {
  const host = await registerHost(browser, "pres", MOBILE);
  await expect(host).toHaveURL(/\/presentations$/);
  const noHScroll = await host.evaluate(
    () => document.documentElement.scrollWidth <= window.innerWidth + 1,
  );
  expect(noHScroll).toBe(true);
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

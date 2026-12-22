import { expect, test } from "@playwright/test";

import { register, registerHost, uniqueEmail } from "../support/test-utils";

// Responsive header dropdown: on mobile (md breakpoint and below) all header
// actions collapse into a burger dropdown at the right of the header — the
// page-level action ("Present") stays on the header, outside the dropdown.
// On desktop the actions stay inline and no burger is shown.

const MOBILE = { viewport: { width: 390, height: 844 } };

test("mobile editor: dedicated header keeps Present, back, title and save status", async ({
  browser,
}) => {
  const host = await registerHost(browser, "hdr", MOBILE);
  // Create the deck from the (unchanged) presentations page, then add a slide
  // from the mobile Slides view (one active zone at a time below 900px).
  await host.getByPlaceholder("New deck title").fill("Header deck");
  await host.getByRole("button", { name: "Create deck", exact: true }).click();
  await expect(host).toHaveURL(/\/presentations\/[^/]+$/);
  await host.getByRole("button", { name: "Slides", exact: true }).click();
  await host.getByRole("button", { name: "Add slide", exact: true }).click();
  await host.getByRole("dialog").locator('button[data-slide-type="pickanswer"]').click();
  const header = host.locator("header");
  // Page-level action stays on the header.
  await expect(header.getByRole("button", { name: "Present", exact: true })).toBeVisible();
  // Dedicated editor bar: back arrow, editable title, save indicator.
  await expect(header.getByRole("button", { name: "Back to my decks" })).toBeVisible();
  await expect(header.getByRole("textbox", { name: "Title" })).toBeVisible();
  await expect(header.getByRole("button", { name: "All changes saved" })).toBeVisible();
  // The menu is visible but disabled while it has no action (no fake entries).
  const menu = header.getByRole("button", { name: "Menu (no action available yet)" });
  await expect(menu).toBeVisible();
  await expect(menu).toBeDisabled();
  // Account actions are NOT on the editor route (they stay on other pages).
  await expect(header.getByRole("link", { name: "My profile" })).toHaveCount(0);
  await expect(header.getByRole("link", { name: "Settings" })).toHaveCount(0);
  // Mobile view switcher below the header: one zone at a time.
  await expect(host.getByRole("button", { name: "Slides", exact: true })).toBeVisible();
  await expect(host.getByRole("button", { name: "Preview", exact: true })).toBeVisible();
  await expect(host.getByRole("button", { name: "Edit", exact: true })).toBeVisible();
  await expect(host.getByRole("button", { name: "Notes", exact: true })).toBeVisible();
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

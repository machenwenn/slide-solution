import { expect, test } from "@playwright/test";

import { register, uniqueEmail } from "../support/test-utils";

// Home + header navigation (spec lot 9b): signed-in users get a localized
// greeting (with display name when set) in the hero, a profile link in the
// header and in the hero, and shortcuts to presentations + participation.
// Anonymous visitors keep the previous hero without greeting/profile link.

test("anonymous home: no greeting, no profile link", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByText("Welcome back!")).toHaveCount(0);
  await expect(page.getByRole("link", { name: "My profile" })).toHaveCount(0);
  // Anonymous hero CTAs: create account + join a session.
  await expect(page.getByRole("link", { name: "Create an account" })).toHaveAttribute(
    "href",
    "/register",
  );
  await expect(page.getByRole("link", { name: "Join a session" })).toHaveAttribute("href", "/play");
});

test("signed-in with display name: greeting with name + profile and presentations links", async ({
  page,
}) => {
  const email = uniqueEmail("greet");
  await register(page, email);
  await expect(page).toHaveURL(/\/profile$/);
  // Set a display name through the settings page.
  await page.goto("/settings");
  await page.getByLabel("Display name", { exact: true }).fill("QA Host");
  await page.getByRole("button", { name: "Save", exact: true }).first().click();
  await expect(page.getByText("Saved.")).toBeVisible();
  // Home hero greets by display name; header and hero link to the profile.
  await page.goto("/");
  await expect(page.getByText("Hello, QA Host!")).toBeVisible();
  await expect(page.getByRole("link", { name: "My profile" }).first()).toHaveAttribute(
    "href",
    "/profile",
  );
  await expect(page.getByRole("link", { name: "Create a presentation" })).toHaveAttribute(
    "href",
    "/presentations",
  );
  await expect(page.getByRole("link", { name: "Join a session" })).toHaveAttribute("href", "/play");
});

test("signed-in without display name: generic greeting", async ({ page }) => {
  await register(page, uniqueEmail("noname"));
  await expect(page).toHaveURL(/\/profile$/);
  await page.goto("/");
  await expect(page.getByText("Welcome back!")).toBeVisible();
  await expect(page.getByRole("link", { name: "My profile" }).first()).toBeVisible();
});

import { expect, test } from "@playwright/test";

import { login, register, uniqueEmail } from "../support/test-utils";

// Settings page (lot 8): optional display name (nullable, 40 max, clearable)
// and password change with current/new/confirm + localized errors.

test("anonymous /settings redirects to /login", async ({ page }) => {
  await page.goto("/settings");
  await expect(page).toHaveURL(/\/login/);
});

test("display name: set, persist after reload, clear", async ({ page }) => {
  const email = uniqueEmail("set");
  await register(page, email);
  // Wait for the post-register redirect: the session cookie is only set once
  // the register mutation resolves, and goto("/settings") before that would
  // bounce to /login.
  await expect(page).toHaveURL(/\/profile$/);
  await page.goto("/settings");
  const field = page.getByLabel("Display name");
  await field.fill("QA Host");
  await page.getByRole("button", { name: "Save", exact: true }).first().click();
  await expect(page.getByText("Saved.")).toBeVisible();
  await page.reload();
  await expect(page.getByLabel("Display name")).toHaveValue("QA Host");
  // Clear it -> back to empty.
  await field.fill("");
  await page.getByRole("button", { name: "Save", exact: true }).first().click();
  await expect(page.getByText("Saved.")).toBeVisible();
  await page.reload();
  await expect(page.getByLabel("Display name")).toHaveValue("");
  // 40-char cap on the input.
  await expect(field).toHaveAttribute("maxlength", "40");
});

test("password change: mismatch and wrong current password show localized errors, then success + login with new password", async ({ page }) => {
  const email = uniqueEmail("pw");
  const password = "oldpassword1";
  await register(page, email, password);
  // Same as above: wait for the session to be established before /settings.
  await expect(page).toHaveURL(/\/profile$/);
  await page.goto("/settings");

  // exact: true — otherwise getByLabel("New password") also matches the
  // "Confirm new password" label (substring, case-insensitive) and strict
  // mode fails with 2 elements.
  const current = page.getByLabel("Current password", { exact: true });
  const next = page.getByLabel("New password", { exact: true });
  const confirm = page.getByLabel("Confirm new password", { exact: true });
  const saveButtons = page.getByRole("button", { name: "Save", exact: true });

  // Mismatched confirmation.
  await current.fill(password);
  await next.fill("newpassword2");
  await confirm.fill("different3");
  await saveButtons.last().click();
  await expect(page.getByText("The new passwords do not match.")).toBeVisible();

  // Wrong current password.
  await current.fill("wrongwrong1");
  await next.fill("newpassword2");
  await confirm.fill("newpassword2");
  await saveButtons.last().click();
  await expect(page.getByText("Current password is incorrect.")).toBeVisible();

  // Success.
  await current.fill(password);
  await next.fill("newpassword2");
  await confirm.fill("newpassword2");
  await saveButtons.last().click();
  await expect(page.getByText(/Password updated/)).toBeVisible();

  // Old password no longer works, new one does.
  await page.getByRole("button", { name: "Sign out", exact: true }).click();
  await expect(page).toHaveURL(/\/login$/);
  await login(page, email, password);
  await expect(page.getByText(/Invalid credentials/)).toBeVisible();
  await login(page, email, "newpassword2");
  // login redirects to the home page (register is the one that lands on /profile)
  await expect(page).toHaveURL(/\/$/);
});

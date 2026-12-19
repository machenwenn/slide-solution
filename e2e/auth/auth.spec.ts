import { expect, test } from "@playwright/test";

import { login, register, registerHost, createDeckWithQuiz, startSession, uniqueEmail } from "../support/test-utils";

// Auth E2E (English UI, the default locale). The "email already taken" case
// uses the seeded QA account (pnpm db:seed: qa-tester@admin.com / adminadmin),
// so the E2E environment must run the seed first (the CI e2e job does).

const QA_EMAIL = "qa-tester@admin.com";
const QA_PASSWORD = "adminadmin";
const SESSION_COOKIE = "slide_solution_session";

test("register auto-logs in and lands on /profile", async ({ page }) => {
  const email = uniqueEmail();
  await register(page, email);
  await expect(page).toHaveURL(/\/profile$/);
  await expect(page.getByText(`Account email: ${email}`)).toBeVisible();
});

test("register with an email already taken shows the CONFLICT error", async ({ page }) => {
  // qa-tester@admin.com exists thanks to the seed. The password only has to
  // pass the min-8 input validation — the email check happens first server-
  // side and returns CONFLICT regardless of the password.
  await register(page, QA_EMAIL, "admin-admin");
  await expect(page.getByText("Email already registered")).toBeVisible();
  await expect(page).toHaveURL(/\/register$/);
});

test("wrong password and unknown email both show the same Invalid credentials", async ({ page }) => {
  await login(page, QA_EMAIL, "wrong-password-1");
  await expect(page.getByText("Invalid credentials")).toBeVisible();

  await login(page, "nobody@example.com", "wrong-password-1");
  await expect(page.getByText("Invalid credentials")).toBeVisible();
});

test("logout then a protected page redirects to /login", async ({ page }) => {
  await register(page, uniqueEmail());
  await expect(page).toHaveURL(/\/profile$/);
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page).toHaveURL(/\/login$/);
  await page.goto("/decks");
  await expect(page).toHaveURL(/\/login/);
  await page.goto("/profile");
  await expect(page).toHaveURL(/\/login/);
});

test("session cookie is httpOnly", async ({ page }) => {
  // Log in with the seeded QA account (also proves the seed works end-to-end).
  await login(page, QA_EMAIL, QA_PASSWORD);
  await expect(page).toHaveURL(/\/$/);
  const cookie = (await page.context().cookies()).find((c) => c.name === SESSION_COOKIE);
  expect(cookie, "session cookie must be set after register/login").toBeDefined();
  expect(cookie?.httpOnly).toBe(true);
});

test("anonymous /host/[pin]: unknown PIN → 404, valid PIN → /login?next=", async ({ browser, page }) => {
  // Unknown PIN is a real 404 even for anonymous visitors (checked before auth).
  const res = await page.goto("/host/123456");
  expect(res?.status()).toBe(404);
  await expect(page.getByText("Page not found")).toBeVisible();

  // A valid PIN of an open session redirects anonymous visitors to /login.
  const host = await registerHost(browser, "owner");
  await createDeckWithQuiz(host, "Owner deck");
  const pin = await startSession(host);
  await page.goto(`/host/${pin}`);
  await expect(page).toHaveURL(/\/login\?next=/);
  expect(new URL(page.url()).searchParams.get("next")).toBe(`/host/${pin}`);
});

test("logged-in non-owner gets a 404 on another account's host page", async ({ browser }) => {
  // No session-existence leak: a valid PIN owned by someone else is
  // indistinguishable from an unknown PIN (404).
  const host = await registerHost(browser, "owner");
  await createDeckWithQuiz(host, "Owner deck");
  const pin = await startSession(host);

  const other = await registerHost(browser, "other");
  const response = await other.goto(`/host/${pin}`);
  expect(response?.status()).toBe(404);
  await expect(other.getByText("Page not found")).toBeVisible();
});

for (const [label, next, expected] of [
  ["internal path", "/profile?tab=sessions#recent", "/profile?tab=sessions#recent"],
  ["ambiguous path", "/folder/..//example.invalid", "/"],
  ["backslash", "/\\example.invalid", "/"],
] as const) {
  test(`login redirect: ${label}`, async ({ page }) => {
    await page.goto("/login?next=" + encodeURIComponent(next));
    const destination = new URL(expected, page.url()).href;
    await page.getByPlaceholder("Email").fill(QA_EMAIL);
    await page.getByPlaceholder(/Password/).fill(QA_PASSWORD);
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await expect(page).toHaveURL(destination);
  });
}

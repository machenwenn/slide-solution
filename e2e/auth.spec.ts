import { expect, test, type Page } from "@playwright/test";

// Auth E2E (English UI, the default locale). The "email already taken" case
// uses the seeded QA account (pnpm db:seed: qa-tester@admin.com / admin), so
// the E2E environment must run the seed first (the CI e2e job does).

const QA_EMAIL = "qa-tester@admin.com";
const SESSION_COOKIE = "slide_solution_session";

function uniqueEmail(): string {
  return `qa-${Date.now()}-${Math.floor(Math.random() * 1e6)}@example.com`;
}

async function register(page: Page, email: string, password: string) {
  await page.goto("/register");
  await page.getByPlaceholder("Email").fill(email);
  await page.getByPlaceholder(/Password/).fill(password);
  await page.getByRole("button", { name: "Create account", exact: true }).click();
}

async function login(page: Page, email: string, password: string) {
  await page.goto("/login");
  await page.getByPlaceholder("Email").fill(email);
  await page.getByPlaceholder(/Password/).fill(password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
}

test("register auto-logs in and lands on /profile", async ({ page }) => {
  const email = uniqueEmail();
  await register(page, email, "sup3r-secret");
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
  const email = uniqueEmail();
  await register(page, email, "sup3r-secret");
  await expect(page).toHaveURL(/\/profile$/);
  // Log out first so the login form is reachable in a clean state.
  await page.goto("/profile");
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page).toHaveURL(/\/login$/);

  await login(page, email, "wrong-password-1");
  await expect(page.getByText("Invalid credentials")).toBeVisible();

  await login(page, "nobody@example.com", "wrong-password-1");
  await expect(page.getByText("Invalid credentials")).toBeVisible();
});

test("logout then a protected page redirects to /login", async ({ page }) => {
  await register(page, uniqueEmail(), "sup3r-secret");
  await expect(page).toHaveURL(/\/profile$/);
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page).toHaveURL(/\/login$/);
  await page.goto("/decks");
  await expect(page).toHaveURL(/\/login/);
  await page.goto("/profile");
  await expect(page).toHaveURL(/\/login/);
});

test("session cookie is httpOnly", async ({ page }) => {
  // Note: the seeded QA account's password ("admin") is shorter than the
  // min-8 input validation, so it cannot log in through the UI; use a fresh
  // registration here — the cookie properties are the same.
  await register(page, uniqueEmail(), "sup3r-secret");
  await expect(page).toHaveURL(/\/profile$/);
  const cookie = (await page.context().cookies()).find((c) => c.name === SESSION_COOKIE);
  expect(cookie, "session cookie must be set after register/login").toBeDefined();
  expect(cookie?.httpOnly).toBe(true);
});

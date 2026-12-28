import { expect, type Browser, type Page } from "@playwright/test";

export function uniqueEmail(prefix = "qa"): string {
  return `${prefix}-${Date.now()}-${Math.floor(Math.random() * 1e6)}@example.com`;
}

export async function register(
  page: Page,
  email: string,
  password = "sup3r-secret",
): Promise<void> {
  await page.goto("/register");
  const emailInput = page.getByPlaceholder("Email");
  const passwordInput = page.getByPlaceholder(/Password/);
  await emailInput.pressSequentially(email);
  await passwordInput.pressSequentially(password);
  await expect(emailInput).toHaveValue(email);
  await expect(passwordInput).toHaveValue(password);
  await page.getByRole("button", { name: "Create account", exact: true }).click();
}

export async function login(
  page: Page,
  email: string,
  password: string,
): Promise<void> {
  await page.goto("/login");
  const emailInput = page.getByPlaceholder("Email");
  const passwordInput = page.getByPlaceholder(/Password/);
  await emailInput.pressSequentially(email);
  await passwordInput.pressSequentially(password);
  await expect(emailInput).toHaveValue(email);
  await expect(passwordInput).toHaveValue(password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
}

/** Registers a fresh host account and lands on /presentations. Returns the page.
 *  `contextOptions` lets a spec pin an explicit desktop viewport (e.g. 1440×900
 *  for the host in the touch dnd suite). */
export async function registerHost(
  browser: Browser,
  prefix = "host",
  contextOptions?: Parameters<Browser["newContext"]>[0],
): Promise<Page> {
  const host = await (await browser.newContext(contextOptions)).newPage();
  await register(host, uniqueEmail(prefix));
  await expect(host).toHaveURL(/\/profile$/);
  await host.getByRole("link", { name: "My decks", exact: true }).click();
  await expect(host).toHaveURL(/\/presentations$/);
  return host;
}

import { expect, test } from "@playwright/test";

// Exhaustive pinFromSearchParam parsing cases are unit-tested in
// packages/shared/src/pin.test.ts. These browser tests cover the integration:
// URLSearchParams repeated-param behavior and the full join flow with error display.

test("repeated ?pin= params: first value wins, no ambiguous reading", async ({ page }) => {
  await page.goto("/play?pin=123456&pin=ABCDEF");
  await expect(page.getByPlaceholder("6-digit PIN")).toHaveValue("123456");
});

test("a 6-digit PIN with no active session shows the localized error on join", async ({ page }) => {
  await page.goto("/play?pin=000000");
  await page.getByPlaceholder("6-digit PIN").fill("000000");
  await page.getByPlaceholder("Display name").fill("Pin Tester");
  await page.getByRole("button", { name: "Join", exact: true }).click();
  await expect(page.getByText("Session not found — check the PIN.")).toBeVisible();
});

import { expect, test } from "@playwright/test";

// ?pin= prefill rule on /play (shared pinFromSearchParam): only a value made
// of exactly 6 ASCII digits is prefilled (leading zero preserved). Anything
// else leaves the field empty — no 404, no forced redirect. Repeated params
// read the first value deterministically.

const CASES: { param: string | null; expected: string }[] = [
  { param: "123456", expected: "123456" },
  { param: "012345", expected: "012345" }, // leading zero kept
  { param: "12345", expected: "" },
  { param: "1234567", expected: "" },
  { param: "ABCDEF", expected: "" },
  { param: "12AB56", expected: "" },
  { param: "", expected: "" },
  { param: null, expected: "" }, // no param at all
];

for (const { param, expected } of CASES) {
  test(`pin=${param ?? "<absent>"} -> field ${expected === "" ? "empty" : `"${expected}"`}`, async ({ page }) => {
    await page.goto(param === null ? "/play" : `/play?pin=${param}`);
    await expect(page.getByPlaceholder("6-digit PIN")).toHaveValue(expected);
  });
}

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

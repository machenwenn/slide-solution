import { expect, test } from "@playwright/test";

import { registerHost } from "../support/test-utils";

// Mobile editor header: on small viewports the dedicated editor bar keeps
// the page-level Present action, the back arrow, the editable title and the
// save status. Account actions stay off the editor route.

const MOBILE = { viewport: { width: 390, height: 844 } };

test("mobile editor: dedicated header keeps Present, back, title and save status", async ({
  browser,
}) => {
  const host = await registerHost(browser, "hdr", MOBILE);
  await host.getByPlaceholder("New deck title").fill("Header deck");
  await host.getByRole("button", { name: "Create deck", exact: true }).click();
  await expect(host).toHaveURL(/\/presentations\/[^/]+$/);
  await host.getByRole("button", { name: "Slides", exact: true }).click();
  await host.getByRole("button", { name: "Add slide", exact: true }).click();
  await host.getByRole("dialog").locator('button[data-slide-type="pickanswer"]').click();
  const header = host.locator("header");
  await expect(header.getByRole("button", { name: "Present", exact: true })).toBeVisible();
  await expect(header.getByRole("button", { name: "Back to my decks" })).toBeVisible();
  await expect(header.getByRole("textbox", { name: "Title" })).toBeVisible();
  await expect(header.getByRole("button", { name: "All changes saved" })).toBeVisible();
  const menu = header.getByRole("button", { name: "Menu (no action available yet)" });
  await expect(menu).toBeVisible();
  await expect(menu).toBeDisabled();
  await expect(header.getByRole("link", { name: "My profile" })).toHaveCount(0);
  await expect(header.getByRole("link", { name: "Settings" })).toHaveCount(0);
  await expect(host.getByRole("button", { name: "Slides", exact: true })).toBeVisible();
  await expect(host.getByRole("button", { name: "Preview", exact: true })).toBeVisible();
  await expect(host.getByRole("button", { name: "Edit", exact: true })).toBeVisible();
  await expect(host.getByRole("button", { name: "Notes", exact: true })).toBeVisible();
});

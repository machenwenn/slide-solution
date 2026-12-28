import { expect, type Browser, type Page } from "@playwright/test";

/** On a deck editor: starts a live session, returns the 6-digit PIN. */
export async function startSession(host: Page): Promise<string> {
  await host.getByRole("button", { name: "Present", exact: true }).click();
  await expect(host).toHaveURL(/\/host\/\d{6}\?sessionId=/);
  return new URL(host.url()).pathname.split("/").pop() ?? "";
}

/** Joins a session as a player from /play?pin=…; waits until the join form is
 *  gone (lobby wait, or directly the live slide when joining late). */
export async function joinPlayer(
  browser: Browser,
  pin: string,
  name: string,
): Promise<Page> {
  const player = await (await browser.newContext()).newPage();
  await player.goto(`/play?pin=${pin}`);
  const pinInput = player.getByPlaceholder("6-digit PIN");
  const nameInput = player.getByPlaceholder("Display name");
  await pinInput.pressSequentially(pin);
  await nameInput.pressSequentially(name);
  await expect(pinInput).toHaveValue(pin);
  await expect(nameInput).toHaveValue(name);
  await player.getByRole("button", { name: "Join", exact: true }).click();
  await expect(player.getByPlaceholder("6-digit PIN")).toHaveCount(0);
  return player;
}

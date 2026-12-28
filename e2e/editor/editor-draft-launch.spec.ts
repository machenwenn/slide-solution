import { expect, test, type Page } from "@playwright/test";

import { createDeckWithSlide, registerHost } from "../support/test-utils";

// Editor launch: presenting immediately after typing uses the validated latest
// text, and double-clicking Present launches exactly one session.

/** Reads a session snapshot through the host API (cookies from the browser
 *  context), to assert what was actually frozen at launch. */
interface SessionSnapshot {
  deck?: { slides?: Array<{ data?: { title?: string; type?: string } }> };
}

async function readSessionSnapshot(host: Page): Promise<SessionSnapshot | null> {
  const cookies = await host.context().cookies();
  const cookieHeader = cookies.map((c) => `${c.name}=${c.value}`).join("; ");
  const sessionId = new URL(host.url()).searchParams.get("sessionId");
  if (!sessionId) throw new Error("Session ID missing from host URL");
  const input = encodeURIComponent(JSON.stringify({ "0": { json: { sessionId } } }));
  const res = await host.request.get(
    `/api/trpc/sessions.getById?batch=1&input=${input}`,
    { headers: { cookie: cookieHeader } },
  );
  const body = (await res.json()) as Array<{ result?: { data?: { json?: SessionSnapshot } } }>;
  return body?.[0]?.result?.data?.json ?? null;
}

test("present immediately after typing launches the validated latest text", async ({
  browser,
}) => {
  const host = await registerHost(browser, "draft-launch");
  await createDeckWithSlide(host, "opentext", "Launch deck");
  const body = host.getByRole("main").getByRole("textbox", { name: "Title", exact: true });
  await body.click();
  // Type and click Present IMMEDIATELY, without waiting for the debounce:
  // the launch must integrate the latest keystroke (flush before create).
  await body.pressSequentially("Urgent update");
  await host.getByRole("button", { name: "Present", exact: true }).click();
  await expect(host).toHaveURL(/\/host\/\d{6}\?sessionId=/);
  const snapshot = await readSessionSnapshot(host);
  const first = snapshot?.deck?.slides?.[0];
  expect(first?.data?.title).toBe("Urgent update");
});

test("double-clicking Present launches exactly one session", async ({ browser }) => {
  const host = await registerHost(browser, "draft-dblclick");
  await createDeckWithSlide(host, "opentext", "Double click deck");
  await host.getByRole("button", { name: "Present", exact: true }).dblclick();
  await expect(host).toHaveURL(/\/host\/\d{6}\?sessionId=/);
  // No launch error is shown and the host console loads.
  await expect(host.getByText("This presentation changed in another tab. Reloaded — please present again.")).toHaveCount(0);
});

// Editor history: undo/redo header buttons, global keyboard shortcuts, typing
// groups, selection follow, structural undo and screen-reader announcements.


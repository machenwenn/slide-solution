import { expect, test, type Page } from "@playwright/test";

import { createDeckWithSlide, registerHost } from "../support/test-utils";

// Editor conflict handling: explicit conflict reload, structural changes from
// another tab, stale-revision launches, refused restores, and lost responses
// that replay on retry without duplicating slides.

/** Adds a slide of the given type through the Add slide dialog. */
async function addSlideOfType(host: Page, type: string): Promise<void> {
  await host.getByRole("button", { name: "Add slide", exact: true }).click();
  const card = host.getByRole("dialog").locator(`button[data-slide-type="${type}"]`);
  await card.click();
  await expect(host.getByRole("dialog")).toHaveCount(0);
}

/** Slide navigation rows are buttons labelled "{position}. {type}". */
function slideRows(host: Page) {
  return host.getByRole("button", { name: /^\d+\. / });
}

/** Presses a history shortcut and waits for the structural replay to fully
 *  settle (mutation response + re-base read). The next shortcut is ignored
 *  while a replay is in flight, so tests must never race one. */
async function pressAndSettle(host: Page, shortcut: string, mutation: string): Promise<void> {
  const mutated = host.waitForResponse((r) => r.url().includes(mutation) && r.ok());
  await host.keyboard.press(shortcut);
  await mutated;
  await host.waitForTimeout(400);
}

test("an explicit conflict reload updates form, note and preview immediately", async ({ browser }) => {
  const host = await registerHost(browser, "draft-conflict");
  await createDeckWithSlide(host, "truefalse", "Conflict deck");

  // A second editor page for the SAME user, loaded before any write: its
  // draft store holds the stale version.
  const other = await host.context().newPage();
  await other.goto(host.url());
  const otherBody = other.getByRole("main").getByRole("textbox", { name: "Question", exact: true });
  await expect(otherBody).toBeVisible();

  // Page A edits the body and the private note; both saves succeed.
  const bodyA = host.getByRole("main").getByRole("textbox", { name: "Question", exact: true });
  const savedBody = host.waitForResponse(
    (r) => r.url().includes("decks.updateSlide") && r.ok(),
  );
  await bodyA.fill("From A");
  await savedBody;
  const savedNote = host.waitForResponse(
    (r) => r.url().includes("decks.updateSpeakerNote") && r.ok(),
  );
  await host.locator("#speaker-note").fill("Note from A");
  await savedNote;

  // Page B edits from its stale version: the server refuses the write.
  await otherBody.fill("From B");
  await other.waitForResponse((r) => r.url().includes("decks.updateSlide"));
  // The conflict banner (with its reload action) appears; the sr-only status
  // and the Next.js route announcer also carry alert roles, so target the
  // banner through its unique button.
  const reloadButton = other.getByRole("button", { name: "Reload slide (discard my draft)" });
  await expect(reloadButton).toBeVisible();

  // Explicit reload: the form, the note and the preview show the server
  // values immediately.
  await reloadButton.click();
  await expect(otherBody).toHaveValue("From A");
  await expect(other.locator("#speaker-note")).toHaveValue("Note from A");
  // The stage preview (projector rendering) shows the reloaded value too.
  await expect(other.locator("[data-slide-stage-surface]")).toContainText("From A");
  await expect(other.getByText("All changes saved")).toBeVisible();
});

test("a structural change from another tab is refused, announced and resynced", async ({
  browser,
}) => {
  const host = await registerHost(browser, "draft-struct");
  await createDeckWithSlide(host, "opentext", "Structure deck");
  await addSlideOfType(host, "truefalse");

  // Second editor page for the same user, loaded before any structural
  // change: it holds the stale structure token.
  const other = await host.context().newPage();
  await other.goto(host.url());
  await expect(other.getByRole("main").getByRole("textbox", { name: "Title", exact: true })).toBeVisible();
  await expect(slideRows(other).first()).toHaveAccessibleName("1. Open Response");

  // Page A moves the first slide down: the move succeeds (fresh token).
  const movedA = host.waitForResponse((r) => r.url().includes("decks.moveSlide") && r.ok());
  await host.getByRole("button", { name: "Down", exact: true }).first().click();
  await movedA;
  await expect(slideRows(host).first()).toHaveAccessibleName("1. True or False");

  // Page B still holds the stale token: its move is refused with CONFLICT,
  // the conflict is announced and the list resyncs to the server order.
  const refusedB = other.waitForResponse((r) => r.url().includes("decks.moveSlide"));
  await other.getByRole("button", { name: "Down", exact: true }).first().click();
  const refused = await refusedB;
  expect(refused.status()).toBe(409);
  await expect(
    other.getByText("The slide list changed in another tab. Reloaded — please retry."),
  ).toBeVisible();
  await expect(slideRows(other).first()).toHaveAccessibleName("1. True or False");

  // With the resynced token, page B can move again (row 2's Up; row 1's is
  // disabled at the boundary).
  const movedB = other.waitForResponse((r) => r.url().includes("decks.moveSlide") && r.ok());
  await other.getByRole("button", { name: "Up", exact: true }).nth(1).click();
  await movedB;
  await expect(slideRows(other).first()).toHaveAccessibleName("1. Open Response");
});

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

test("a launch from a stale revision is refused, announced and retryable", async ({
  browser,
}) => {
  const host = await registerHost(browser, "draft-stale-launch");
  await createDeckWithSlide(host, "opentext", "Stale launch deck");

  // Second editor page holding the stale revision.
  const other = await host.context().newPage();
  await other.goto(host.url());
  await expect(other.getByRole("main").getByRole("textbox", { name: "Title", exact: true })).toBeVisible();

  // Page A edits and saves; page B still holds the previous slide version.
  const bodyA = host.getByRole("main").getByRole("textbox", { name: "Title", exact: true });
  const saved = host.waitForResponse((r) => r.url().includes("decks.updateSlide") && r.ok());
  await bodyA.click();
  await bodyA.pressSequentially("Newer revision");
  await saved;

  // Page B presents from its stale revision: the server refuses the launch.
  await other.getByRole("button", { name: "Present", exact: true }).click();
  await expect(
    other.getByText("This presentation changed in another tab. Reloaded — please present again."),
  ).toBeVisible();
  await expect(other).not.toHaveURL(/\/host\//);

  // After the resync, presenting again succeeds from the fresh revision.
  await other.getByRole("button", { name: "Present", exact: true }).click();
  await expect(other).toHaveURL(/\/host\/\d{6}\?sessionId=/);
  const snapshot = await readSessionSnapshot(other);
  expect(snapshot?.deck?.slides?.[0]?.data?.title).toBe("Newer revision");
});

test("a refused restore is announced and never becomes a silent success", async ({
  browser,
}) => {
  const host = await registerHost(browser, "coord-refused");
  await createDeckWithSlide(host, "opentext", "Refused deck");
  await addSlideOfType(host, "opentext");
  const rows = slideRows(host);
  await expect(rows).toHaveCount(2);

  await host.route("**/api/trpc/decks.restoreSlide**", (route) => route.abort());

  const deleted = host.waitForResponse((r) => r.url().includes("decks.deleteSlide") && r.ok());
  await host.getByRole("button", { name: "Delete", exact: true }).nth(1).click();
  await deleted;
  await expect(rows).toHaveCount(1);

  await host.keyboard.press("Control+z");
  // The replay fails: the problem is announced and the command stays
  // available for a retry — no silent success.
  await expect(
    host.getByText("This action could not be applied. Retry, or reload the slide."),
  ).toBeVisible();
  await expect(host.getByRole("button", { name: "Undo", exact: true })).toBeEnabled();
  await expect(rows).toHaveCount(1);
  await host.unroute("**/api/trpc/decks.restoreSlide**");
});

test("a restore whose response is lost replays on retry without duplicating the slide", async ({
  browser,
}) => {
  const host = await registerHost(browser, "idem-restore");
  await createDeckWithSlide(host, "opentext", "Idem deck");
  await addSlideOfType(host, "opentext");
  const rows = slideRows(host);
  await expect(rows).toHaveCount(2);

  // Edit the second slide and save.
  await rows.nth(1).click();
  const body = host.getByRole("main").getByRole("textbox", { name: "Title", exact: true });
  const saved = host.waitForResponse((r) => r.url().includes("decks.updateSlide") && r.ok());
  await body.fill("precious");
  await saved;
  await expect(host.getByText("All changes saved")).toBeVisible();

  // Delete the second slide.
  const deleted = host.waitForResponse((r) => r.url().includes("decks.deleteSlide") && r.ok());
  await host.getByRole("button", { name: "Delete", exact: true }).nth(1).click();
  await deleted;
  await expect(rows).toHaveCount(1);

  // The restore COMMITS on the server but its response never reaches the
  // page (lost response): the replay fails, the problem is announced and
  // the command stays available.
  await host.route("**/api/trpc/decks.restoreSlide**", async (route) => {
    await route.fetch();
    await route.abort();
  });
  await host.keyboard.press("Control+z");
  await expect(
    host.getByText("This action could not be applied. Retry, or reload the slide."),
  ).toBeVisible();
  await expect(rows).toHaveCount(1);
  await host.unroute("**/api/trpc/decks.restoreSlide**");

  // The retry reuses the same operation key: the server REPLAYS the original
  // result instead of creating a second copy of the slide.
  await host.keyboard.press("Control+z");
  await expect(rows).toHaveCount(2);
  await rows.nth(1).click();
  await expect(host.getByRole("main").getByRole("textbox", { name: "Title", exact: true })).toHaveValue("precious");
});

test("a lost group delete response replays on retry and an immediate launch waits for the redo", async ({
  browser,
}) => {
  const host = await registerHost(browser, "group-lost");
  await createDeckWithSlide(host, "opentext", "Lost group deck");
  await addSlideOfType(host, "pickanswer");
  const rows = slideRows(host);
  await expect(rows).toHaveCount(3);

  // Undo of the add commits on the server but its response is lost.
  await host.route("**/api/trpc/decks.deleteSlides**", async (route) => {
    await route.fetch();
    await route.abort();
  });
  await host.keyboard.press("Control+z");
  await expect(
    host.getByText("This action could not be applied. Retry, or reload the slide."),
  ).toBeVisible();
  await expect(rows).toHaveCount(3);
  await host.unroute("**/api/trpc/decks.deleteSlides**");

  // The retry reuses the same key: the server replays the group delete.
  await pressAndSettle(host, "Control+z", "decks.deleteSlides");
  await expect(rows).toHaveCount(1);

  // Redo restores the pair; Present is clicked IMMEDIATELY while the group
  // restore is in flight — the launch must wait and include both slides.
  let sessionCreates = 0;
  host.on("request", (r) => {
    if (r.url().includes("sessions.create")) sessionCreates += 1;
  });
  await host.keyboard.press("Control+Shift+z");
  await host.getByRole("button", { name: "Present", exact: true }).click();
  await expect(host).toHaveURL(/\/host\/\d{6}\?sessionId=/);
  expect(sessionCreates).toBe(1);
  const snapshot = await readSessionSnapshot(host);
  expect(snapshot?.deck?.slides).toHaveLength(3);
});

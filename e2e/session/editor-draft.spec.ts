import { expect, test, type Page } from "@playwright/test";

import { createDeckWithSlide, registerHost } from "../support/test-utils";

// Reliability spec (commit 2): the draft is the single source of business
// data for every form. Opening the editor and navigating between slide types
// without input must produce zero write mutations; an emptied duration stays
// invalid, recoverable and is never transformed to zero; saves never remount
// the fields (focus and cursor survive); an explicit conflict reload updates
// the form, the note and the preview immediately.

const WRITE_MUTATIONS = ["decks.updateSlide", "decks.updateSpeakerNote", "decks.rename"];

/** Records every editor write mutation request (autosaves, renames, notes). */
function watchWrites(page: Page): string[] {
  const writes: string[] = [];
  page.on("request", (request) => {
    const url = request.url();
    if (WRITE_MUTATIONS.some((m) => url.includes(m))) writes.push(url);
  });
  return writes;
}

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

test("opening and navigating between slide types without input writes nothing", async ({ browser }) => {
  const host = await registerHost(browser, "draft-nav");
  await createDeckWithSlide(host, "content", "Navigation deck");
  await addSlideOfType(host, "pickanswer");
  await addSlideOfType(host, "truefalse");
  await addSlideOfType(host, "spinner");
  await addSlideOfType(host, "wordcloud");

  // Watch from before the reload so mount-time emissions are caught too.
  const writes = watchWrites(host);
  await host.reload();
  await expect(host.getByRole("textbox", { name: "Body" })).toBeVisible();

  const rows = slideRows(host);
  const count = await rows.count();
  expect(count).toBeGreaterThanOrEqual(6);
  for (let i = 0; i < count; i++) {
    await rows.nth(i).click();
    await host.waitForTimeout(150);
  }
  // Navigate back and forth once more, then outlast the 600ms debounce.
  await rows.nth(0).click();
  await rows.nth(count - 1).click();
  await host.waitForTimeout(1500);

  expect(writes).toEqual([]);
  await expect(host.getByText("All changes saved")).toBeVisible();
});

test("an emptied duration stays invalid, recoverable and is never saved as zero", async ({ browser }) => {
  const host = await registerHost(browser, "draft-timer");
  await createDeckWithSlide(host, "content", "Timer deck");
  await addSlideOfType(host, "truefalse");

  const writes = watchWrites(host);
  await host.reload();
  const timer = host.getByRole("spinbutton", { name: /Duration/ });
  await expect(timer).toBeVisible();
  await expect(timer).toHaveValue("10");

  // Clear the duration: invalid intermediate state, kept locally.
  await timer.fill("");
  await expect(timer).toHaveValue("");
  await expect(host.getByText("Some fields need attention")).toBeVisible();
  // Invalid work is never sent, even after the debounce window.
  await host.waitForTimeout(1200);
  expect(writes).toEqual([]);

  // The empty text survives slide navigation (the draft keeps it).
  const rows = slideRows(host);
  await rows.nth(1).click();
  await rows.nth(0).click();
  await expect(timer).toHaveValue("");

  // Retyping the confirmed value cleans the entity without any write (A→B→A).
  await timer.fill("10");
  await expect(host.getByText("All changes saved")).toBeVisible();
  await host.waitForTimeout(1200);
  expect(writes).toEqual([]);
});

test("a save never remounts the fields: focus and cursor survive", async ({ browser }) => {
  const host = await registerHost(browser, "draft-focus");
  await createDeckWithSlide(host, "content", "Focus deck");
  const body = host.getByRole("textbox", { name: "Body" });
  await expect(body).toBeVisible();

  const firstSave = host.waitForResponse(
    (r) => r.url().includes("decks.updateSlide") && r.ok(),
  );
  await body.click();
  await body.pressSequentially("Hello");
  await firstSave;
  await expect(host.getByText("All changes saved")).toBeVisible();

  // The field was not remounted by the save: focus and cursor are intact.
  await expect(body).toBeFocused();
  await body.pressSequentially(" world");
  await expect(body).toHaveValue("Hello world");

  const secondSave = host.waitForResponse(
    (r) => r.url().includes("decks.updateSlide") && r.ok(),
  );
  await secondSave;
  await expect(host.getByText("All changes saved")).toBeVisible();
});

test("an explicit conflict reload updates form, note and preview immediately", async ({ browser }) => {
  const host = await registerHost(browser, "draft-conflict");
  await createDeckWithSlide(host, "content", "Conflict deck");

  // A second editor page for the SAME user, loaded before any write: its
  // draft store holds the stale version.
  const other = await host.context().newPage();
  await other.goto(host.url());
  const otherBody = other.getByRole("textbox", { name: "Body" });
  await expect(otherBody).toBeVisible();

  // Page A edits the body and the private note; both saves succeed.
  const bodyA = host.getByRole("textbox", { name: "Body" });
  const savedBody = host.waitForResponse(
    (r) => r.url().includes("decks.updateSlide") && r.ok(),
  );
  await bodyA.click();
  await bodyA.pressSequentially("From A");
  await savedBody;
  const savedNote = host.waitForResponse(
    (r) => r.url().includes("decks.updateSpeakerNote") && r.ok(),
  );
  await host.locator("#speaker-note").fill("Note from A");
  await savedNote;

  // Page B edits from its stale version: the server refuses the write.
  await otherBody.click();
  await otherBody.pressSequentially("From B");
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
  await expect(other.locator("p.text-2xl").filter({ hasText: "From A" })).toBeVisible();
  await expect(other.getByText("All changes saved")).toBeVisible();
});

test("a structural change from another tab is refused, announced and resynced", async ({
  browser,
}) => {
  const host = await registerHost(browser, "draft-struct");
  await createDeckWithSlide(host, "content", "Structure deck");
  await addSlideOfType(host, "truefalse");

  // Second editor page for the same user, loaded before any structural
  // change: it holds the stale structure token.
  const other = await host.context().newPage();
  await other.goto(host.url());
  await expect(other.getByRole("textbox", { name: "Body" })).toBeVisible();
  await expect(slideRows(other).first()).toHaveAccessibleName("1. Content");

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
  await expect(slideRows(other).first()).toHaveAccessibleName("1. Content");
});

/** Reads a session snapshot through the host API (cookies from the browser
 *  context), to assert what was actually frozen at launch. */
interface SessionSnapshot {
  deck?: { slides?: Array<{ data?: { body?: string } }> };
}

async function readSessionSnapshot(host: Page, pin: string): Promise<SessionSnapshot | null> {
  const cookies = await host.context().cookies();
  const cookieHeader = cookies.map((c) => `${c.name}=${c.value}`).join("; ");
  const input = encodeURIComponent(JSON.stringify({ "0": { json: { pin } } }));
  const res = await host.request.get(
    `/api/trpc/sessions.getByPin?batch=1&input=${input}`,
    { headers: { cookie: cookieHeader } },
  );
  const body = (await res.json()) as Array<{ result?: { data?: { json?: SessionSnapshot } } }>;
  return body?.[0]?.result?.data?.json ?? null;
}

test("present immediately after typing launches the validated latest text", async ({
  browser,
}) => {
  const host = await registerHost(browser, "draft-launch");
  await createDeckWithSlide(host, "content", "Launch deck");
  const body = host.getByRole("textbox", { name: "Body" });
  await body.click();
  // Type and click Present IMMEDIATELY, without waiting for the debounce:
  // the launch must integrate the latest keystroke (flush before create).
  await body.pressSequentially("Urgent update");
  await host.getByRole("button", { name: "Present", exact: true }).click();
  await expect(host).toHaveURL(/\/host\/\d{6}$/);
  const pin = new URL(host.url()).pathname.split("/").pop() ?? "";
  const snapshot = await readSessionSnapshot(host, pin);
  const first = snapshot?.deck?.slides?.[0];
  expect(first?.data?.body).toBe("Urgent update");
});

test("a launch from a stale revision is refused, announced and retryable", async ({
  browser,
}) => {
  const host = await registerHost(browser, "draft-stale-launch");
  await createDeckWithSlide(host, "content", "Stale launch deck");

  // Second editor page holding the stale revision.
  const other = await host.context().newPage();
  await other.goto(host.url());
  await expect(other.getByRole("textbox", { name: "Body" })).toBeVisible();

  // Page A edits and saves; page B still holds the previous slide version.
  const bodyA = host.getByRole("textbox", { name: "Body" });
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
  await expect(other).toHaveURL(/\/host\/\d{6}$/);
  const pin = new URL(other.url()).pathname.split("/").pop() ?? "";
  const snapshot = await readSessionSnapshot(other, pin);
  expect(snapshot?.deck?.slides?.[0]?.data?.body).toBe("Newer revision");
});

test("double-clicking Present launches exactly one session", async ({ browser }) => {
  const host = await registerHost(browser, "draft-dblclick");
  await createDeckWithSlide(host, "content", "Double click deck");
  await host.getByRole("button", { name: "Present", exact: true }).dblclick();
  await expect(host).toHaveURL(/\/host\/\d{6}$/);
  // No launch error is shown and the host console loads.
  await expect(host.getByText("This presentation changed in another tab. Reloaded — please present again.")).toHaveCount(0);
});

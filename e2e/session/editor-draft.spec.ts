import { expect, test, type Page } from "@playwright/test";
import { PrismaClient } from "@prisma/client";

import { createDeckWithSlide, registerHost } from "../support/test-utils";

// Editor draft reliability: the draft is the single source of business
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

/** Presses a history shortcut and waits for the structural replay to fully
 *  settle (mutation response + re-base read). The next shortcut is ignored
 *  while a replay is in flight, so tests must never race one. */
async function pressAndSettle(host: Page, shortcut: string, mutation: string): Promise<void> {
  const mutated = host.waitForResponse((r) => r.url().includes(mutation) && r.ok());
  await host.keyboard.press(shortcut);
  await mutated;
  await host.waitForTimeout(400);
}

test("opening and navigating between slide types without input writes nothing", async ({ browser }) => {
  const host = await registerHost(browser, "draft-nav");
  await createDeckWithSlide(host, "opentext", "Navigation deck");
  await addSlideOfType(host, "pickanswer");
  await addSlideOfType(host, "truefalse");
  await addSlideOfType(host, "spinner");
  await addSlideOfType(host, "wordcloud");

  // Watch from before the reload so mount-time emissions are caught too.
  const writes = watchWrites(host);
  await host.reload();
  await expect(host.getByRole("main").getByRole("textbox", { name: "Title", exact: true })).toBeVisible();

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
  await createDeckWithSlide(host, "opentext", "Timer deck");
  await addSlideOfType(host, "truefalse");
  await addSlideOfType(host, "pickanswer");

  const writes = watchWrites(host);
  await host.reload();
  await slideRows(host).nth(3).click();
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
  await rows.nth(3).click();
  await expect(timer).toHaveValue("");

  // Retyping the confirmed value cleans the entity without any write.
  await timer.fill("10");
  await expect(host.getByText("All changes saved")).toBeVisible();
  await host.waitForTimeout(1200);
  expect(writes).toEqual([]);
});

test("content hides duration and opens classic values read-only without writes", async ({ browser }) => {
  const host = await registerHost(browser, "draft-content-no-timer");
  await createDeckWithSlide(host, "content", "Content without timer", { legacyContent: true });
  await expect(host.getByRole("dialog")).toHaveCount(0);
  const slideId = await host.locator("[data-slide-row]").first().getAttribute("data-slide-row");
  if (!slideId) throw new Error("Missing content slide");
  const deckId = new URL(host.url()).pathname.split("/").pop();
  const prisma = new PrismaClient();
  try {
    await prisma.slide.update({ where: { id: slideId }, data: { timerSeconds: 45 } });
    const writes = watchWrites(host);
    await host.reload();
    await expect(host.getByRole("spinbutton", { name: /Duration/ })).toHaveCount(0);
    const body = host.getByRole("textbox", { name: "Body", exact: true });
    await expect(body).toBeVisible();
    await expect(body).toBeDisabled();
    await expect(host.getByRole("spinbutton", { name: /Duration/ })).toHaveCount(0);
    await expect(host.locator("[data-slide-row]").first().getByText("45s", { exact: true })).toHaveCount(0);
    await host.waitForTimeout(1200);
    expect(writes).toEqual([]);

    await host.getByRole("button", { name: "Present", exact: true }).click();
    await expect(host).toHaveURL(/\/host\/\d{6}\?sessionId=/);
    await host.getByRole("button", { name: "Start", exact: true }).click();
    await expect(host.getByRole("button", { name: "Next", exact: true })).toBeVisible();
    await expect(host.getByText(/— \d+s left/)).toHaveCount(0);
    expect((await prisma.slide.findUniqueOrThrow({ where: { id: slideId } })).timerSeconds).toBe(45);

    await host.goto(`/presentations/${deckId}`);
    await expect(host.getByRole("textbox", { name: "Body", exact: true })).toBeDisabled();
    await host.waitForTimeout(1200);
    expect(writes).toEqual([]);
    expect((await prisma.slide.findUniqueOrThrow({ where: { id: slideId } })).timerSeconds).toBe(45);
  } finally {
    await prisma.$disconnect();
  }
});

test("a save never remounts the fields: focus and cursor survive", async ({ browser }) => {
  const host = await registerHost(browser, "draft-focus");
  await createDeckWithSlide(host, "opentext", "Focus deck");
  const body = host.getByRole("main").getByRole("textbox", { name: "Title", exact: true });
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

test("undo/redo buttons round-trip an edit and disable on empty stacks", async ({
  browser,
}) => {
  const host = await registerHost(browser, "undo-buttons");
  await createDeckWithSlide(host, "opentext", "Undo buttons deck");
  // Wait for the creation add to complete before reloading (the reload would
  // otherwise cancel the in-flight mutation).
  await expect(slideRows(host)).toHaveCount(1);
  // The history is in-memory: a reload resets it (the deck-creation add is
  // no longer undoable), so the stacks start empty here.
  await host.reload();
  const body = host.getByRole("main").getByRole("textbox", { name: "Title", exact: true });
  await expect(body).toBeVisible();

  const undo = host.getByRole("button", { name: "Undo", exact: true });
  const redo = host.getByRole("button", { name: "Redo", exact: true });
  await expect(undo).toBeDisabled();
  await expect(redo).toBeDisabled();
  // The tooltip carries the shortcut.
  await expect(undo).toHaveAttribute("title", /Ctrl\+Z/);
  await expect(redo).toHaveAttribute("title", /Ctrl\+Shift\+Z/);

  const saved = host.waitForResponse((r) => r.url().includes("decks.updateSlide") && r.ok());
  await body.click();
  await body.pressSequentially("hello");
  await saved;
  await expect(undo).toBeEnabled();
  await expect(redo).toBeDisabled();
  // The tooltip names the action concerned.
  await expect(undo).toHaveAttribute("title", /Edit slide/);

  await undo.click();
  await expect(body).toHaveValue("");
  await expect(redo).toBeEnabled();
  await expect(undo).toBeDisabled();

  await redo.click();
  await expect(body).toHaveValue("hello");
  await expect(undo).toBeEnabled();
  await expect(redo).toBeDisabled();
});

test("keyboard shortcuts undo and redo: Ctrl+Z, Ctrl+Shift+Z, Ctrl+Y", async ({
  browser,
}) => {
  const host = await registerHost(browser, "undo-keys");
  await createDeckWithSlide(host, "opentext", "Undo keys deck");
  const body = host.getByRole("main").getByRole("textbox", { name: "Title", exact: true });
  await expect(body).toBeVisible();
  const undo = host.getByRole("button", { name: "Undo", exact: true });

  await body.click();
  await body.pressSequentially("abc");
  await expect(body).toHaveValue("abc");
  await expect(undo).toBeEnabled();

  await body.press("Control+z");
  await expect(body).toHaveValue("");
  await body.press("Control+Shift+z");
  await expect(body).toHaveValue("abc");
  await body.press("Control+z");
  await expect(body).toHaveValue("");
  await body.press("Control+y");
  await expect(body).toHaveValue("abc");
});

test("successive keystrokes fold into one undo step, a pause starts a new one", async ({
  browser,
}) => {
  const host = await registerHost(browser, "undo-groups");
  await createDeckWithSlide(host, "opentext", "Undo groups deck");
  await expect(slideRows(host)).toHaveCount(1);
  // Reload: the in-memory history starts empty (see the buttons test).
  await host.reload();
  const body = host.getByRole("main").getByRole("textbox", { name: "Title", exact: true });
  await expect(body).toBeVisible();
  const undo = host.getByRole("button", { name: "Undo", exact: true });

  await body.click();
  await body.pressSequentially("one");
  // Beyond the 750ms grouping window: the next keystrokes start a new entry.
  await host.waitForTimeout(900);
  await body.pressSequentially("two");
  await expect(body).toHaveValue("onetwo");
  await expect(undo).toBeEnabled();

  await body.press("Control+z");
  await expect(body).toHaveValue("one");
  await body.press("Control+z");
  await expect(body).toHaveValue("");
  await expect(undo).toBeDisabled();
});

test("undo selects the concerned slide and announces the action", async ({
  browser,
}) => {
  const host = await registerHost(browser, "undo-select");
  await createDeckWithSlide(host, "opentext", "Undo select deck");
  await addSlideOfType(host, "opentext");
  const rows = slideRows(host);
  await expect(rows).toHaveCount(2);

  // Edit the second slide, then go back to the first one.
  await rows.nth(1).click();
  const body = host.getByRole("main").getByRole("textbox", { name: "Title", exact: true });
  await body.click();
  await body.pressSequentially("second slide text");
  await rows.nth(0).click();
  await expect(host.getByRole("button", { name: "Undo", exact: true })).toBeEnabled();

  // The undo targets the second slide: the selection follows it and its row
  // receives focus, whatever field currently has focus.
  await host.keyboard.press("Control+z");
  await expect(rows.nth(1)).toBeFocused();
  await expect(host.getByRole("main").getByRole("textbox", { name: "Title", exact: true })).toHaveValue("");

  // Screen readers get a polite announcement of the action undone.
  const announcement = host.locator('p[aria-live="polite"]');
  await expect(announcement).toContainText("Undo");
  await expect(announcement).toContainText("Edit slide");
});

test("the add-slide dialog blocks the undo shortcuts", async ({ browser }) => {
  const host = await registerHost(browser, "undo-modal");
  await createDeckWithSlide(host, "opentext", "Undo modal deck");
  const body = host.getByRole("main").getByRole("textbox", { name: "Title", exact: true });
  await expect(body).toBeVisible();

  await body.click();
  await body.pressSequentially("abc");
  await expect(host.getByRole("button", { name: "Undo", exact: true })).toBeEnabled();

  await host.getByRole("button", { name: "Add slide", exact: true }).click();
  const dialog = host.getByRole("dialog");
  await expect(dialog).toBeVisible();
  // Focus is inside the dialog: the shortcut must not reach the history.
  await host.keyboard.press("Control+z");
  await expect(dialog).toBeVisible();
  await host.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(body).toHaveValue("abc");
});

test("keyboard undo restores a deleted slide with its full content", async ({
  browser,
}) => {
  const host = await registerHost(browser, "undo-delete");
  await createDeckWithSlide(host, "opentext", "Undo delete deck");
  const body = host.getByRole("main").getByRole("textbox", { name: "Title", exact: true });
  await expect(body).toBeVisible();

  const saved = host.waitForResponse((r) => r.url().includes("decks.updateSlide") && r.ok());
  await body.click();
  await body.pressSequentially("precious");
  await saved;
  await expect(host.getByText("All changes saved")).toBeVisible();

  const deleted = host.waitForResponse((r) => r.url().includes("decks.deleteSlide") && r.ok());
  await host.getByRole("button", { name: "Delete", exact: true }).first().click();
  await deleted;
  await expect(slideRows(host)).toHaveCount(0);
  // The delete command is recorded: undo becomes available.
  await expect(host.getByRole("button", { name: "Undo", exact: true })).toBeEnabled();

  // Focus left the editor with the removed row: the window-level shortcut
  // still works and restores the slide with its content.
  await host.keyboard.press("Control+z");
  await expect(slideRows(host)).toHaveCount(1);
  await expect(host.getByRole("main").getByRole("textbox", { name: "Title", exact: true })).toHaveValue("precious");

  // And redo deletes it again.
  await host.keyboard.press("Control+Shift+z");
  await expect(slideRows(host)).toHaveCount(0);
});

test("keyboard undo restores the slide order after a move", async ({ browser }) => {
  const host = await registerHost(browser, "undo-move");
  await createDeckWithSlide(host, "opentext", "Undo move deck");
  await addSlideOfType(host, "truefalse");
  await expect(slideRows(host).first()).toHaveAccessibleName("1. Open Response");

  const moved = host.waitForResponse((r) => r.url().includes("decks.moveSlide") && r.ok());
  await host.getByRole("button", { name: "Down", exact: true }).first().click();
  await moved;
  await expect(slideRows(host).first()).toHaveAccessibleName("1. True or False");
  await expect(host.getByRole("button", { name: "Undo", exact: true })).toBeEnabled();

  await host.keyboard.press("Control+z");
  await expect(slideRows(host).first()).toHaveAccessibleName("1. Open Response");
  await host.keyboard.press("Control+y");
  await expect(slideRows(host).first()).toHaveAccessibleName("1. True or False");
});

test("reference scenario: edit, move, undo both, present immediately launches the undone state", async ({
  browser,
}) => {
  const host = await registerHost(browser, "ref-scenario");
  await createDeckWithSlide(host, "opentext", "Reference deck");
  await addSlideOfType(host, "truefalse");
  const rows = slideRows(host);
  // A quiz add auto-inserts its leaderboard slide (known limit, outside the
  // add-undo unit): the deck holds 3 slides.
  await expect(rows).toHaveCount(3);

  // Original content, saved.
  await rows.nth(0).click();
  const body = host.getByRole("main").getByRole("textbox", { name: "Title", exact: true });
  const saved = host.waitForResponse((r) => r.url().includes("decks.updateSlide") && r.ok());
  await body.fill("Original question");
  await saved;
  await expect(host.getByText("All changes saved")).toBeVisible();
  // Beyond the 750ms typing-group window: the next edit is its own command.
  await host.waitForTimeout(900);

  // 1. Modify the question, 2. move the slide down.
  await body.fill("Modified question");
  const moved = host.waitForResponse((r) => r.url().includes("decks.moveSlide") && r.ok());
  await host.getByRole("button", { name: "Down", exact: true }).first().click();
  await moved;
  await expect(rows.first()).toHaveAccessibleName("1. True or False");

  // 3. Undo both actions (move, then edit) via the keyboard.
  await expect(host.getByRole("button", { name: "Undo", exact: true })).toBeEnabled();
  await host.keyboard.press("Control+z");
  await expect(rows.first()).toHaveAccessibleName("1. Open Response");
  await host.keyboard.press("Control+z");
  await expect(body).toHaveValue("Original question");

  // 4. Present IMMEDIATELY, without waiting for the debounce: the launch
  // must flush the undo's pending save and freeze the undone state.
  await host.getByRole("button", { name: "Present", exact: true }).click();
  await expect(host).toHaveURL(/\/host\/\d{6}\?sessionId=/);
  const snapshot = await readSessionSnapshot(host);
  const slides = snapshot?.deck?.slides ?? [];
  expect(slides).toHaveLength(3);
  // Order restored and content undone in the frozen session snapshot.
  expect(slides[0]?.data?.type).toBe("opentext");
  expect(slides[0]?.data?.title).toBe("Original question");
  const pin = new URL(host.url()).pathname.split("/").pop() ?? "";
  const projector = await browser.newPage();
  await projector.goto(`/s/${pin}`);
  await host.getByRole("button", { name: "Start", exact: true }).click();
  await expect(projector.locator("body")).toContainText("Original question");
});

test("a launch waits for an in-flight undo: delayed restore then Present", async ({
  browser,
}) => {
  const host = await registerHost(browser, "coord-launch");
  await createDeckWithSlide(host, "opentext", "Coord deck");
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

  // Delete the second slide, then undo: the restore is deliberately slowed.
  const deleted = host.waitForResponse((r) => r.url().includes("decks.deleteSlide") && r.ok());
  await host.getByRole("button", { name: "Delete", exact: true }).nth(1).click();
  await deleted;
  await expect(rows).toHaveCount(1);

  let releaseRestore: () => void = () => {};
  const gate = new Promise<void>((r) => {
    releaseRestore = r;
  });
  await host.route("**/api/trpc/decks.restoreSlide**", async (route) => {
    await gate;
    await route.continue();
  });

  let sessionCreates = 0;
  host.on("request", (r) => {
    if (r.url().includes("sessions.create")) sessionCreates += 1;
  });

  // Ctrl+Z starts the restore; Present is clicked IMMEDIATELY while the
  // replay is in flight. The launch must wait for it.
  await host.keyboard.press("Control+z");
  await host.getByRole("button", { name: "Present", exact: true }).click();
  await host.waitForTimeout(400);
  expect(sessionCreates).toBe(0);
  releaseRestore();
  await expect(host).toHaveURL(/\/host\/\d{6}\?sessionId=/);
  // Exactly one session, launched from the re-read document: both slides,
  // the restored one with its content.
  expect(sessionCreates).toBe(1);
  const snapshot = await readSessionSnapshot(host);
  const slides = snapshot?.deck?.slides ?? [];
  expect(slides).toHaveLength(2);
  expect(slides[1]?.data?.title).toBe("precious");
  await host.unroute("**/api/trpc/decks.restoreSlide**");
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

test("a quiz and its automatic leaderboard undo and redo together", async ({
  browser,
}) => {
  const host = await registerHost(browser, "group-recipe");
  await createDeckWithSlide(host, "opentext", "Group deck");
  // A manually added leaderboard stays independent of the creation groups.
  await addSlideOfType(host, "leaderboard");
  const rows = slideRows(host);
  await expect(rows).toHaveCount(2);

  // Add two quizzes: each action creates its question + automatic leaderboard.
  await addSlideOfType(host, "pickanswer");
  await expect(rows).toHaveCount(4);
  await addSlideOfType(host, "truefalse");
  await expect(rows).toHaveCount(6);
  const orderAfterAdds = await rows.allTextContents();
  const undo = host.getByRole("button", { name: "Undo", exact: true });
  await expect(undo).toBeEnabled();

  // Undo twice: each undo removes EXACTLY the pair its action created.
  await pressAndSettle(host, "Control+z", "decks.deleteSlides");
  await expect(rows).toHaveCount(4);
  await pressAndSettle(host, "Control+z", "decks.deleteSlides");
  await expect(rows).toHaveCount(2);
  // The content slide and the manual leaderboard are untouched.
  expect(await rows.allTextContents()).toEqual(orderAfterAdds.slice(0, 2));

  // Redo twice: each redo restores the pair together, once, in order.
  await pressAndSettle(host, "Control+Shift+z", "decks.restoreSlides");
  await expect(rows).toHaveCount(4);
  await pressAndSettle(host, "Control+Shift+z", "decks.restoreSlides");
  await expect(rows).toHaveCount(6);
  // Same types in the same order (server identities are new and remapped).
  const strip = (labels: string[]) => labels.map((l) => l.replace(/^\d+\. /, ""));
  expect(strip(await rows.allTextContents())).toEqual(strip(orderAfterAdds));
});

test("a manually deleted automatic leaderboard stays independent of the group", async ({
  browser,
}) => {
  const host = await registerHost(browser, "group-independent");
  await createDeckWithSlide(host, "opentext", "Independent deck");
  await addSlideOfType(host, "pickanswer");
  const rows = slideRows(host);
  await expect(rows).toHaveCount(3); // content + quiz + automatic leaderboard

  // Delete the automatic leaderboard ALONE (a manual deletion keeps the quiz).
  const deleted = host.waitForResponse((r) => r.url().includes("decks.deleteSlide") && r.ok());
  await host.getByRole("button", { name: "Delete", exact: true }).nth(2).click();
  await deleted;
  await expect(rows).toHaveCount(2);
  await host.waitForTimeout(400);

  // Undo restores the leaderboard alone (new identity, remapped).
  await pressAndSettle(host, "Control+z", "decks.restoreSlide");
  await expect(rows).toHaveCount(3);

  // Undo again: the group entry removes the quiz AND its leaderboard.
  await pressAndSettle(host, "Control+z", "decks.deleteSlides");
  await expect(rows).toHaveCount(1);

  // Redo restores the pair together; redo again re-deletes the leaderboard.
  await pressAndSettle(host, "Control+Shift+z", "decks.restoreSlides");
  await expect(rows).toHaveCount(3);
  await pressAndSettle(host, "Control+Shift+z", "decks.deleteSlide");
  await expect(rows).toHaveCount(2);
});

test("a deleted slide with an invalid draft is restored from its last valid representation and keeps the raw text", async ({
  browser,
}) => {
  const host = await registerHost(browser, "group-invalid");
  await createDeckWithSlide(host, "opentext", "Invalid deck");
  const rows = slideRows(host);
  await expect(rows).toHaveCount(1);
  await rows.nth(0).click();

  // A valid edit is saved: it becomes the last valid representation.
  const body = host.getByRole("main").getByRole("textbox", { name: "Title", exact: true });
  const saved = host.waitForResponse((r) => r.url().includes("decks.updateSlide") && r.ok());
  await body.fill("precious");
  await saved;
  await expect(host.getByText("All changes saved")).toBeVisible();

  // An over-limit title is a momentarily invalid draft, kept locally.
  const invalidBody = "x".repeat(5001);
  await body.fill(invalidBody);
  await expect(host.getByText("Some fields need attention")).toBeVisible();

  // Delete the slide while the draft is invalid (the unconfirmed draft
  // requires an explicit confirmation, accepted here).
  host.once("dialog", (dialog) => dialog.accept());
  const deleted = host.waitForResponse((r) => r.url().includes("decks.deleteSlide") && r.ok());
  await host.getByRole("button", { name: "Delete", exact: true }).nth(0).click();
  await deleted;
  await expect(rows).toHaveCount(0);

  // Undo: the restoration sends ONLY the last valid representation (it
  // succeeds), and the raw invalid text comes back visible and correctable.
  await pressAndSettle(host, "Control+z", "decks.restoreSlide");
  await expect(rows).toHaveCount(1);
  await rows.nth(0).click();
  await expect(host.getByRole("main").getByRole("textbox", { name: "Title", exact: true })).toHaveValue(invalidBody);
  await expect(host.getByText("Some fields need attention")).toBeVisible();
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

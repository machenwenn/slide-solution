import { expect, test, type Page } from "@playwright/test";

import { createDeckWithSlide, registerHost } from "../support/test-utils";

// Editor history (undo/redo): button and keyboard shortcuts, keystroke
// folding, slide selection on undo, structural restore (deleted slides, slide
// order, quiz+leaderboard groups), and launch interaction with in-flight undo.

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


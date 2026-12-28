import { expect, test, type Page, type Response } from "@playwright/test";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import {
  addLegacyContentSlide,
  createDeckWithSlide,
  registerHost,
  startSession,
} from "../support/test-utils";

const authorMarkers = ["data-convert-graphic", "data-graphic-number-field"] as const;
type AuthorMarker = (typeof authorMarkers)[number];

interface DeckResponse {
  id: string;
  slides: Array<{ id: string; type?: string; data: { type: string } }>;
}

function watchAuthorChunks(page: Page) {
  const matches: Record<AuthorMarker, Set<string>> = {
    "data-convert-graphic": new Set(),
    "data-graphic-number-field": new Set(),
  };
  const pending = new Set<Promise<void>>();
  const listener = (response: Response) => {
    if (!new URL(response.url()).pathname.endsWith(".js")) return;
    const task = response.text().then((body) => {
      for (const marker of authorMarkers) {
        if (body.includes(marker)) matches[marker].add(response.url());
      }
    }).catch(() => undefined).finally(() => {
      pending.delete(task);
    });
    pending.add(task);
  };
  page.on("response", listener);
  return {
    matches,
    async flush() {
      await page.waitForTimeout(150);
      await Promise.all([...pending]);
    },
    stop() {
      page.off("response", listener);
    },
  };
}

async function readDeck(host: Page): Promise<DeckResponse> {
  const deckId = new URL(host.url()).pathname.split("/").pop();
  const cookies = await host.context().cookies();
  const cookie = cookies.map((entry) => `${entry.name}=${entry.value}`).join("; ");
  const input = encodeURIComponent(JSON.stringify({ "0": { json: { id: deckId } } }));
  const response = await host.request.get(`/api/trpc/decks.get?batch=1&input=${input}`, {
    headers: { cookie },
  });
  const body = await response.json() as Array<{ result?: { data?: { json?: DeckResponse } } }>;
  const deck = body[0]?.result?.data?.json;
  if (!deck) throw new Error("Deck response missing");
  return deck;
}

async function addSlide(host: Page, type: "pickanswer"): Promise<void> {
  await host.getByRole("button", { name: "Add slide", exact: true }).click();
  const dialog = host.getByRole("dialog");
  const created = host.waitForResponse((response) =>
    response.url().includes("decks.addSlide") && response.ok(),
  );
  await dialog.locator(`button[data-slide-type='${type}']`).click();
  await created;
  await expect(dialog).toHaveCount(0);
}

function waitForSave(host: Page) {
  return host.waitForResponse((response) =>
    response.url().includes("decks.updateSlide") && response.ok(),
  );
}

function resourceSnapshot(page: Page) {
  return page.evaluate(() => ({
    navigation: performance.getEntriesByType("navigation").map((entry) => {
      const navigation = entry as PerformanceNavigationTiming;
      return {
        domContentLoadedMs: navigation.domContentLoadedEventEnd,
        loadMs: navigation.loadEventEnd,
      };
    }),
    javascript: performance.getEntriesByType("resource")
      .filter((entry) => new URL(entry.name).pathname.endsWith(".js"))
      .map((entry) => {
        const resource = entry as PerformanceResourceTiming;
        return {
          name: resource.name,
          startMs: resource.startTime,
          responseEndMs: resource.responseEnd,
          durationMs: resource.duration,
          transferBytes: resource.transferSize,
          encodedBodyBytes: resource.encodedBodySize,
        };
      }),
  }));
}

async function observeFirstGraphic(page: Page) {
  await page.addInitScript(() => {
    const samples: Array<{ atMs: number; text: string }> = [];
    Object.assign(window, { __contentGraphicSamples: samples });
    const observer = new MutationObserver(() => {
      const plan = document.querySelector("[data-graphic-viewport='true']");
      if (!plan) return;
      const text = plan.textContent ?? "";
      if (samples.at(-1)?.text === text) return;
      samples.push({ atMs: performance.now(), text });
    });
    observer.observe(document, { childList: true, subtree: true, characterData: true });
  });
}

function graphicSamples(page: Page) {
  return page.evaluate(() => {
    const scoped = window as unknown as {
      __contentGraphicSamples?: Array<{ atMs: number; text: string }>;
    };
    return scoped.__contentGraphicSamples ?? [];
  });
}

test("delayed and failed Content author chunks stay isolated to the editor", async ({ browser }) => {
  test.setTimeout(120_000);
  const host = await registerHost(browser, "graphic-boundaries-editor");
  const scripts = watchAuthorChunks(host);
  try {
    await createDeckWithSlide(host, "content", "Graphic boundaries editor", { legacyContent: true });
    const body = host.getByRole("textbox", { name: "Body" });
    await expect(body).toBeVisible();
    await expect.poll(() => scripts.matches["data-convert-graphic"].size).toBeGreaterThan(0);
    const chunkUrl = [...scripts.matches["data-convert-graphic"]][0];
    if (!chunkUrl) throw new Error("Content editor chunk missing");

    let saved = waitForSave(host);
    await body.fill("Slide A");
    await saved;
    await addLegacyContentSlide(host);
    const secondBody = host.getByRole("textbox", { name: "Body" });
    await expect(secondBody).toBeVisible();
    saved = waitForSave(host);
    await secondBody.fill("Slide B");
    await saved;
    await addSlide(host, "pickanswer");

    const deck = await readDeck(host);
    const first = deck.slides[0];
    const second = deck.slides[1];
    const quiz = deck.slides[2];
    if (!first || !second || !quiz) throw new Error("Boundary slides missing");

    let announceDelay!: () => void;
    const delayed = new Promise<void>((resolve) => {
      announceDelay = resolve;
    });
    let releaseDelay!: () => void;
    const delayGate = new Promise<void>((resolve) => {
      releaseDelay = resolve;
    });
    let delayedOnce = false;
    await host.route("**/*", async (route) => {
      if (route.request().url() === chunkUrl && !delayedOnce) {
        delayedOnce = true;
        announceDelay();
        await delayGate;
      }
      await route.continue();
    });
    const reloading = host.reload({ waitUntil: "commit" });
    await delayed;
    await host.locator(`[data-slide-row='${second.id}']`).click();
    releaseDelay();
    await reloading;
    await expect(host.getByRole("textbox", { name: "Body" })).toHaveValue("Slide B");

    await host.locator(`[data-slide-row='${quiz.id}']`).click();
    await expect(host.getByText("New question").first()).toBeVisible();
    await expect(host.getByRole("textbox", { name: "Body" })).toHaveCount(0);

    await host.locator(`[data-slide-row='${first.id}']`).click();
    await expect(host.getByRole("textbox", { name: "Body" })).toHaveValue("Slide A");
    await host.unroute("**/*");
    await host.route("**/*", (route) => {
      if (route.request().url() === chunkUrl) return route.abort();
      return route.continue();
    });
    await host.reload();
    await expect(host.getByText("The content editor could not be loaded. Your draft is unchanged.")).toBeVisible();
    await host.unroute("**/*");
    await host.getByRole("button", { name: "Retry", exact: true }).click();
    await expect(host.getByRole("textbox", { name: "Body" })).toHaveValue("Slide A");

    const reportPath = "test-results/content-rendering-boundaries/editor-browser.json";
    await mkdir(dirname(reportPath), { recursive: true });
    await writeFile(reportPath, `${JSON.stringify({
      authorChunkLoadedInEditor: true,
      delayedChunkSelection: "slide-b",
      delayedChunkRenderedPreviousSlide: false,
      localizedLoadFailure: true,
      localizedLoadRetry: true,
    }, null, 2)}\n`);
  } finally {
    scripts.stop();
    await host.context().close();
  }
});

test("player and projector render the first graphic without author chunks", async ({ browser }) => {
  test.setTimeout(120_000);
  const host = await registerHost(browser, "graphic-boundaries-player");
  await createDeckWithSlide(host, "content", "Graphic boundaries player", { legacyContent: true });
  const body = host.getByRole("textbox", { name: "Body" });
  await expect(body).toBeVisible();
  let saved = waitForSave(host);
  await host.getByRole("main").getByRole("textbox", { name: "Title", exact: true }).fill("Presentation title");
  await saved;
  saved = waitForSave(host);
  await body.fill("Supporting subtitle");
  await saved;
  await host.locator("[data-convert-graphic]").click();
  const converted = waitForSave(host);
  await host.locator("[data-graphic-preset='title']").click();
  await converted;
  await expect(host.locator("[data-gesture-id^='title-']")).toBeVisible();
  const pin = await startSession(host);
  await host.getByRole("button", { name: "Start", exact: true }).click();

  const player = await (await browser.newContext()).newPage();
  const playerScripts = watchAuthorChunks(player);
  await observeFirstGraphic(player);
  await player.goto(`/play?pin=${pin}`);
  await expect(player.getByRole("button", { name: "Join", exact: true })).toBeVisible();
  const initialResources = await resourceSnapshot(player);
  await player.getByPlaceholder("6-digit PIN").fill(pin);
  await player.getByPlaceholder("Display name").fill("Boundary player");
  const joinedAt = Date.now();
  await player.getByRole("button", { name: "Join", exact: true }).click();
  await expect(player.locator("[data-element-id^='title-']").first()).toBeVisible();
  const firstGraphicMs = Date.now() - joinedAt;
  await playerScripts.flush();
  for (const marker of authorMarkers) expect(playerScripts.matches[marker].size).toBe(0);
  const displayedResources = await resourceSnapshot(player);
  const samples = await graphicSamples(player);
  expect(samples.length).toBeGreaterThan(0);
  expect(samples[0]?.text).toContain("Presentation title");
  playerScripts.stop();

  const projector = await (await browser.newContext()).newPage();
  const projectorScripts = watchAuthorChunks(projector);
  await projector.goto(`/s/${pin}`);
  await expect(projector.locator("[data-element-id^='title-']").first()).toBeVisible();
  await projectorScripts.flush();
  for (const marker of authorMarkers) expect(projectorScripts.matches[marker].size).toBe(0);
  projectorScripts.stop();

  const reportPath = "test-results/content-rendering-boundaries/public-browser.json";
  await mkdir(dirname(reportPath), { recursive: true });
  await writeFile(reportPath, `${JSON.stringify({
    firstGraphicMs,
    initialResources,
    displayedResources,
    firstGraphicSamples: samples,
    playerAuthorChunks: {},
    projectorAuthorChunks: {},
  }, null, 2)}\n`);
  await host.context().close();
  await player.context().close();
  await projector.context().close();
});

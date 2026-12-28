// Performance measurement for the deck editor.
// Runs against a real migrated PostgreSQL and a production build:
// Usage: start the app, then `SMOKE_URL=http://localhost:3001 node scripts/perf-editor.mjs`
//
// Creates decks of 100 and 500 slides through the real API, opens the editor
// in chromium and measures, on the same environment: editor load, typing
// latency (input and preview), write-request count during a typing burst,
// move round-trip, undo latency, long tasks and JS heap growth. Exits
// non-zero when a sanity threshold is exceeded; the numbers are reported in
// the PR.
import { chromium } from "@playwright/test";
import { randomUUID } from "node:crypto";

const BASE = process.env.SMOKE_URL ?? "http://localhost:3001";
const SIZES = (process.env.PERF_SIZES ?? "100,500").split(",").map(Number);

const results = [];
function check(name, ok, detail) {
  results.push([name, !!ok]);
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail !== undefined ? `  -> ${detail}` : ""}`);
  if (!ok) process.exitCode = 1;
}

async function trpc(path, input, cookie) {
  const res = await fetch(`${BASE}/api/trpc/${path}?batch=1`, {
    method: "POST",
    headers: { "content-type": "application/json", ...(cookie ? { cookie } : {}) },
    body: JSON.stringify({ "0": { json: input } }),
  });
  const setCookie = res.headers.get("set-cookie");
  const body = await res.json();
  return {
    status: res.status,
    data: body?.[0]?.result?.data?.json ?? null,
    error: body?.[0]?.error?.json ?? null,
    cookie: setCookie ? setCookie.split(";")[0] : cookie,
  };
}

async function createDeck(size) {
  const email = `perf-${size}-${Date.now()}@example.com`;
  let r = await trpc("auth.register", { email, password: "password123" });
  if (!r.cookie) throw new Error(`register failed: ${JSON.stringify(r.error)}`);
  const cookie = r.cookie;
  r = await trpc("decks.create", { title: `Perf deck ${size}` }, cookie);
  const deckId = r.data?.id;
  if (!deckId) throw new Error(`decks.create failed: ${JSON.stringify(r.error)}`);
  // Content slides never auto-insert a leaderboard: each successful add
  // increments the structure token by exactly one (verified by
  // smoke-concurrency), so the token is tracked locally instead of re-read.
  let structureVersion = 0;
  for (let i = 0; i < size; i++) {
    r = await trpc(
      "decks.addSlide",
      { id: deckId, type: "content", structureVersion, operationKey: randomUUID() },
      cookie,
    );
    if (!r.data?.id) throw new Error(`addSlide ${i} failed: ${JSON.stringify(r.error)}`);
    structureVersion += 1;
  }
  return { cookie, deckId, email };
}

async function measure(size) {
  const { cookie, deckId } = await createDeck(size);
  const [name, value] = cookie.split("=");
  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 1366, height: 768 } });
  await context.addCookies([{ name, value, url: BASE }]);
  const page = await context.newPage();

  const writeRequests = { count: 0 };
  page.on("request", (req) => {
    if (req.url().includes("decks.updateSlide")) writeRequests.count += 1;
  });

  // Editor load.
  const t0 = Date.now();
  await page.goto(`${BASE}/presentations/${deckId}`);
  const gesture = page.locator("[data-gesture-id^='title-']").first();
  await gesture.waitFor({ state: "visible", timeout: 120000 });
  const loadMs = Date.now() - t0;
  await gesture.dblclick();
  const input = page.locator("[data-graphic-text-input^='title-']").first();
  await input.waitFor({ state: "visible", timeout: 120000 });

  // Long tasks during the whole session (render cost proxy).
  await page.evaluate(() => {
    window.__longTasks = { count: 0, totalMs: 0 };
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        window.__longTasks.count += 1;
        window.__longTasks.totalMs += entry.duration;
      }
    }).observe({ entryTypes: ["longtask"] });
  });

  // Typing latency: keystroke -> input value, then -> preview text.
  // Retry until hydration accepts the edit instead of wiping an early keystroke.
  const typeInInput = async (text) => {
    const start = Date.now();
    for (let attempt = 0; attempt < 10; attempt++) {
      await input.click();
      await page.keyboard.type(text);
      try {
        await page.waitForFunction(
          (t) => [...document.querySelectorAll("textarea")].some((el) => el.value.includes(t)),
          text,
          { timeout: 5000 },
        );
        return Date.now() - start;
      } catch {
        // Not hydrated yet: retry.
      }
    }
    throw new Error("typing never reached the textarea");
  };
  const inputMs = await typeInInput("x");
  const previewStart = Date.now();
  await page
    .locator("[data-slide-stage-surface]")
    .filter({ hasText: "x" })
    .first()
    .waitFor({ state: "visible", timeout: 30000 });
  const previewMs = Date.now() - previewStart;

  // Typing burst: 20 keystrokes, then count the write requests they caused
  // (debounced saves: far fewer than one per keystroke).
  writeRequests.count = 0;
  const burstStart = Date.now();
  await page.keyboard.type("abcdefghijklmnopqrst", { delay: 20 });
  const burstMs = Date.now() - burstStart;
  await page.waitForTimeout(1500); // outlast the 600ms debounce
  const burstWrites = writeRequests.count;

  const heap = await page.evaluate(() => performance.memory?.usedJSHeapSize ?? 0);

  // Move round-trip: move row 1 down and wait for the server response.
  const moveStart = Date.now();
  const moved = page.waitForResponse((r) => r.url().includes("decks.moveSlide") && r.ok());
  await page.getByRole("button", { name: "Down", exact: true }).first().click();
  await moved;
  const moveMs = Date.now() - moveStart;

  // Undo latency: header button reverts the move (register the response
  // wait BEFORE the click to avoid the race).
  const undoStart = Date.now();
  const undone = page.waitForResponse((r) => r.url().includes("decks.moveSlide") && r.ok());
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await undone;
  const undoMs = Date.now() - undoStart;

  const longTasks = await page.evaluate(() => window.__longTasks);

  await browser.close();
  return { size, loadMs, inputMs, previewMs, burstMs, burstWrites, moveMs, undoMs, heap, longTasks };
}

for (const size of SIZES) {
  const m = await measure(size);
  console.log(
    `\n== ${m.size} slides ==\n` +
      `  editor load:        ${m.loadMs} ms\n` +
      `  typing -> input:    ${m.inputMs} ms\n` +
      `  typing -> preview:  ${m.previewMs} ms\n` +
      `  20-keystroke burst: ${m.burstMs} ms, ${m.burstWrites} write request(s)\n` +
      `  move round-trip:    ${m.moveMs} ms\n` +
      `  undo round-trip:    ${m.undoMs} ms\n` +
      `  JS heap:            ${Math.round(m.heap / 1024 / 1024)} MiB\n` +
      `  long tasks:         ${m.longTasks.count} (${Math.round(m.longTasks.totalMs)} ms total)`,
  );
  // Sanity thresholds on this environment (report numbers, catch runaway
  // regressions): the editor must stay interactive, not instant.
  check(`${m.size} slides: editor loads`, m.loadMs < 120000, `${m.loadMs} ms`);
  check(`${m.size} slides: typing stays interactive`, m.inputMs < 2000, `${m.inputMs} ms`);
  check(`${m.size} slides: burst writes are debounced`, m.burstWrites <= 4, m.burstWrites);
  check(`${m.size} slides: move completes`, m.moveMs < 15000, `${m.moveMs} ms`);
  check(`${m.size} slides: undo completes`, m.undoMs < 15000, `${m.undoMs} ms`);
}

const failed = results.filter(([, ok]) => !ok).length;
console.log(`\n${results.length - failed}/${results.length} checks passed`);

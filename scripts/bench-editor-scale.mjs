import { randomUUID } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { chromium, expect } from "@playwright/test";
import { PrismaClient } from "@prisma/client";
import { contentDataFromGraphic, contentGraphic } from "../packages/shared/src/index.ts";

const base = process.env.BASE_URL;
const databaseUrl = process.env.DATABASE_URL;
const label = process.env.BENCH_LABEL ?? "current";
const graphic = process.env.BENCH_GRAPHIC === "1";
if (!base || !databaseUrl) throw new Error("BASE_URL and DATABASE_URL are required");
const prisma = new PrismaClient();
const email = `scale-${label}-${Date.now()}@example.test`;
let browser;

async function trpc(path, input, cookie) {
  const response = await fetch(`${base}/api/trpc/${path}?batch=1`, {
    method: "POST",
    headers: { "content-type": "application/json", cookie },
    body: JSON.stringify({ "0": { json: input } }),
  });
  const body = await response.json();
  if (!response.ok) throw new Error(JSON.stringify(body?.[0]?.error ?? body));
  return body?.[0]?.result?.data?.json;
}

async function cookieHeader(page) {
  const cookies = await page.context().cookies();
  return cookies.map((entry) => `${entry.name}=${entry.value}`).join("; ");
}

async function waitForDeck(page, count) {
  await expect(page.locator("[data-slide-row]")).toHaveCount(count, { timeout: 120_000 });
  await expect(page.getByText("All changes saved").first()).toBeVisible({ timeout: 120_000 });
}

function slideData(index) {
  if (!graphic) {
    return {
      type: "opentext",
      title: `Slide ${index + 1}`,
      prompt: `Body ${index + 1} é和 😀`,
    };
  }
  const historical = contentGraphic.createGraphicPreset("title", {
    labels: {
      title: `Graphic ${index + 1}`,
      subtitle: `Graphic body ${index + 1} é和 😀`,
    },
    createId: (role) => `${role}-scale-${index}`,
  });
  return contentDataFromGraphic(contentGraphic.convertGraphicV1ToV2(historical));
}

try {
  browser = await chromium.launch({ headless: true });
  const host = await (await browser.newContext({
    baseURL: base,
    viewport: { width: 1280, height: 720 },
  })).newPage();
  await host.goto("/register");
  await host.getByPlaceholder("Email").fill(email);
  await host.getByPlaceholder(/Password/).fill("sup3r-secret");
  await host.getByRole("button", { name: "Create account", exact: true }).click();
  await expect(host).toHaveURL(/\/profile$/);
  const cookie = await cookieHeader(host);
  const results = [];

  for (const count of [100, 500]) {
    const deck = await trpc("decks.create", { title: `Scale ${label} ${count}` }, cookie);
    await prisma.slide.createMany({
      data: Array.from({ length: count }, (_, index) => ({
        id: `scale-${randomUUID()}-${index}`,
        deckId: deck.id,
        position: index,
        type: graphic ? "content" : "opentext",
        data: slideData(index),
        timerSeconds: graphic ? null : 10,
        speakerNotes: null,
        version: 0,
      })),
    });

    await host.goto(`/presentations/${deck.id}`);
    await waitForDeck(host, count);
    const loadMs = [];
    for (let attempt = 0; attempt < 3; attempt++) {
      const started = performance.now();
      await host.reload();
      await waitForDeck(host, count);
      loadMs.push(performance.now() - started);
    }

    let input = host.getByRole("main").getByRole("textbox", { name: "Title", exact: true });
    if (graphic) {
      await host.locator("[data-gesture-id^='title-']").dblclick();
      input = host.locator("[data-graphic-text-input^='title-']");
      await expect(input).toBeVisible();
    }
    let saveRequests = 0;
    const countSave = (request) => {
      if (request.url().includes("decks.updateSlide")) saveRequests += 1;
    };
    host.on("request", countSave);
    const typingStarted = performance.now();
    await input.pressSequentially("ABCDEFGHIJKL", { delay: 20 });
    const typingMs = performance.now() - typingStarted;
    await host.waitForTimeout(1400);
    const typingSaveRequests = saveRequests;

    saveRequests = 0;
    const rows = host.locator("[data-slide-row]");
    await rows.nth(1).click();
    await rows.nth(0).click();
    await host.setViewportSize({ width: 1024, height: 768 });
    await host.setViewportSize({ width: 1280, height: 720 });
    await host.waitForTimeout(800);
    const selectionResizeSaveRequests = saveRequests;
    host.off("request", countSave);
    check(typingSaveRequests === 1, `${label}/${count}: typing groups into one save`);
    check(selectionResizeSaveRequests === 0, `${label}/${count}: selection and resize save nothing`);
    let presentMs = null;
    if (graphic) {
      const presentStarted = performance.now();
      await host.getByRole("button", { name: "Present", exact: true }).click();
      await expect(host).toHaveURL(/\/host\/\d{6}$/, { timeout: 120_000 });
      presentMs = performance.now() - presentStarted;
      check(await prisma.gameSession.count({ where: { deckId: deck.id } }) === 1, `${label}/${count}: graphic present creates one session`);
    }
    results.push({
      label,
      count,
      loadMs,
      medianLoadMs: loadMs.sort((a, b) => a - b)[Math.floor(loadMs.length / 2)],
      typingMs,
      typingMsPerCharacter: typingMs / 12,
      typingSaveRequests,
      selectionResizeSaveRequests,
      presentMs,
    });
    await prisma.gameSession.deleteMany({ where: { deckId: deck.id } });
    await prisma.deck.deleteMany({ where: { id: deck.id } });
    console.log(JSON.stringify(results.at(-1)));
  }

  if (process.env.BENCH_OUTPUT) {
    await writeFile(process.env.BENCH_OUTPUT, `${JSON.stringify(results, null, 2)}\n`);
  }
} finally {
  if (browser) await browser.close();
  await prisma.gameSession.deleteMany({ where: { host: { email } } });
  await prisma.deck.deleteMany({ where: { title: { startsWith: `Scale ${label} ` } } });
  await prisma.user.deleteMany({ where: { email } });
  await prisma.$disconnect();
}

function check(condition, message) {
  if (!condition) throw new Error(message);
  console.log(`ok - ${message}`);
}

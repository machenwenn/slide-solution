import { expect, test, type Page } from "@playwright/test";
import { PrismaClient } from "@prisma/client";

import {
  createDeck,
  createDeckWithQuiz,
  graphicSlideData,
  joinPlayer,
  registerHost,
  reloadDeck,
  seedContentSlide,
  startSession,
} from "../support/test-utils";

interface SessionRead {
  session?: {
    startSlideId?: string | null;
    navigationRevision?: number;
  };
  deck?: {
    slides?: Array<{ id: string; data?: { title?: string } }>;
  };
}

async function readSession(host: Page): Promise<SessionRead> {
  const sessionId = new URL(host.url()).searchParams.get("sessionId");
  if (!sessionId) throw new Error("Session ID missing");
  const cookies = await host.context().cookies();
  const cookie = cookies.map((entry) => `${entry.name}=${entry.value}`).join("; ");
  const input = encodeURIComponent(JSON.stringify({ "0": { json: { sessionId } } }));
  const response = await host.request.get(`/api/trpc/sessions.getById?batch=1&input=${input}`, {
    headers: { cookie },
  });
  const body = await response.json() as Array<{ result?: { data?: { json?: SessionRead } } }>;
  const result = body[0]?.result?.data?.json;
  if (!result) throw new Error("Session read failed");
  return result;
}

async function seedThreeContentSlides(host: Page) {
  const deckId = await createDeck(host, "Navigation deck");
  const first = await seedContentSlide(deckId, graphicSlideData("title", {
    title: "First slide",
    subtitle: "First body",
  }));
  const second = await seedContentSlide(deckId, graphicSlideData("title", {
    title: "Second slide",
    subtitle: "Second body",
  }));
  const third = await seedContentSlide(deckId, graphicSlideData("title", {
    title: "Third slide",
    subtitle: "Third body",
  }));
  await reloadDeck(host);
  return { deckId, first, second, third };
}

test("starts at the selected slide and navigates by keyboard and private rail", async ({
  browser,
}) => {
  const host = await registerHost(browser, "navigation-target");
  const { first, second } = await seedThreeContentSlides(host);
  await host.locator(`[data-slide-row="${second}"]`).click();
  await host.getByText("Presentation options", { exact: true }).click();
  await host.getByRole("button", { name: "From this slide · 2", exact: true }).click();
  await expect(host).toHaveURL(/\/host\/\d{6}\?sessionId=/);
  const pin = new URL(host.url()).pathname.split("/").pop() ?? "";
  expect((await readSession(host)).session?.startSlideId).toBe(second);

  const player = await joinPlayer(browser, pin, "Navigation Player");
  const projector = await browser.newPage();
  await projector.goto(`/s/${pin}`);
  await host.getByRole("button", { name: "Start", exact: true }).click();
  await expect(player.getByText("Second slide", { exact: true })).toBeVisible();
  await expect(projector.getByText("Second slide", { exact: true })).toBeVisible();
  await expect(player.getByText("First slide", { exact: true })).toHaveCount(0);
  await expect(player.getByText("Third slide", { exact: true })).toHaveCount(0);

  await host.locator("h1").click();
  await host.keyboard.press("3");
  await host.keyboard.press("Enter");
  await expect(player.getByText("Third slide", { exact: true })).toBeVisible();
  await host.keyboard.press("ArrowLeft");
  await expect(host.getByText("Read-only review", { exact: true })).toBeVisible();
  await expect(player.getByText("Second slide", { exact: true })).toBeVisible();
  await host.keyboard.press("9");
  await host.keyboard.press("9");
  await host.keyboard.press("Enter");
  await expect(host.getByText("Enter a valid slide number.")).toBeVisible();

  await host.getByRole("button", { name: /^Slide 1:/ }).click();
  await expect(player.getByText("First slide", { exact: true })).toBeVisible();
  await expect(host.getByText("Read-only review", { exact: true })).toBeVisible();
  await host.getByRole("link", { name: "Back to editor", exact: true }).click();
  await expect(host).toHaveURL(new RegExp(`/presentations/[^/]+\\?slideId=${first}$`));
  await expect(host.locator("main")).toContainText("First slide");
});

test("returns to a scored quiz read-only without changing the score after reload", async ({
  browser,
}) => {
  const host = await registerHost(browser, "navigation-quiz");
  await createDeckWithQuiz(host, "Review quiz deck");
  const pin = await startSession(host);
  const player = await joinPlayer(browser, pin, "Quiz Player");
  await host.getByRole("button", { name: "Start", exact: true }).click();
  await player.getByRole("button", { name: "Option 1", exact: true }).click();
  await expect(host.getByRole("button", { name: "Reveal", exact: true })).toBeVisible();
  await host.getByRole("button", { name: "Next", exact: true }).click();
  await expect(player.getByRole("heading", { name: "Leaderboard" })).toBeVisible();
  const scoreText = await player.getByText(/your score:/).textContent();
  const score = scoreText?.match(/your score: (\d+)/)?.[1];
  expect(score).toBeDefined();
  const scorePattern = new RegExp(`your score: ${score}\\b`);

  await host.getByRole("button", { name: "Previous", exact: true }).click();
  await expect(host.getByText("Read-only review", { exact: true })).toBeVisible();
  await expect(player.getByRole("button", { name: "Option 1", exact: true })).toHaveCount(0);
  await expect(player.getByText(scorePattern)).toBeVisible();
  await player.reload();
  await expect(player.getByText(scorePattern)).toBeVisible();
  await expect(player.getByRole("button", { name: "Option 1", exact: true })).toHaveCount(0);

  await host.getByRole("button", { name: "Next", exact: true }).click();
  await expect(player.getByRole("heading", { name: "Leaderboard" })).toBeVisible();
  await expect(player.getByText(scorePattern)).toBeVisible();
});

test("next closes an unanswered untimed quiz exactly once", async ({ browser }) => {
  const host = await registerHost(browser, "navigation-untimed");
  await createDeckWithQuiz(host, "Untimed quiz deck");
  const deckId = new URL(host.url()).pathname.split("/").pop();
  if (!deckId) throw new Error("Deck ID missing");
  const prisma = new PrismaClient();
  try {
    await prisma.slide.updateMany({ where: { deckId }, data: { timerSeconds: null } });
  } finally {
    await prisma.$disconnect();
  }
  await reloadDeck(host);
  const pin = await startSession(host);
  const player = await joinPlayer(browser, pin, "Silent Player");
  await host.getByRole("button", { name: "Start", exact: true }).click();
  await host.getByRole("button", { name: "Next", exact: true }).click();
  await expect(player.getByRole("heading", { name: "Leaderboard" })).toBeVisible();
  await expect(player.getByText(/your score: 0\b/)).toBeVisible();
  expect((await readSession(host)).session?.navigationRevision).toBe(2);
});

test("serializes two host consoles attempting the same transition", async ({
  browser,
}) => {
  const host = await registerHost(browser, "navigation-concurrent");
  await seedThreeContentSlides(host);
  const pin = await startSession(host);
  const player = await joinPlayer(browser, pin, "Concurrent Player");
  const secondPlayer = await joinPlayer(browser, pin, "Second Concurrent Player");
  const projector = await browser.newPage();
  await projector.goto(`/s/${pin}`);
  const secondHost = await host.context().newPage();
  await secondHost.goto(host.url());
  await expect(secondHost.getByRole("heading", { name: `Host console — PIN ${pin}` })).toBeVisible();
  await host.getByRole("button", { name: "Start", exact: true }).click();
  await expect(player.getByText("First slide", { exact: true })).toBeVisible();
  await expect(secondHost.getByText("First slide", { exact: true }).first()).toBeVisible();

  await Promise.all([
    host.getByRole("button", { name: "Next", exact: true }).click(),
    secondHost.getByRole("button", { name: "Next", exact: true }).click(),
  ]);

  await expect(player.getByText("Second slide", { exact: true })).toBeVisible();
  await expect(secondPlayer.getByText("Second slide", { exact: true })).toBeVisible();
  await expect(projector.getByText("Second slide", { exact: true })).toBeVisible();
  await expect(host.getByText(/slide 2\/3/)).toBeVisible();
  await expect(secondHost.getByText(/slide 2\/3/)).toBeVisible();
  expect((await readSession(host)).session?.navigationRevision).toBe(2);
  await expect(player.getByText("Third slide", { exact: true })).toHaveCount(0);
  await expect(secondPlayer.getByText("Third slide", { exact: true })).toHaveCount(0);
  await expect(projector.getByText("Third slide", { exact: true })).toHaveCount(0);
});

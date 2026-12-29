import { createRequire } from "node:module";
import { expect, test, type Page } from "@playwright/test";
import { PrismaClient } from "@prisma/client";

import {
  SOCKET_EVENTS,
  type HostCommandAck,
  type HostHelloAck,
} from "../../packages/shared/src/index";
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

interface TestSocket {
  on(event: "connect", listener: () => void): void;
  on(event: "connect_error", listener: (error: Error) => void): void;
  emit(event: string, payload: unknown, callback: (ack: unknown) => void): void;
  disconnect(): void;
}

const socketClient = createRequire(`${process.cwd()}/apps/web/server.mts`)("socket.io-client") as {
  io: (url: string, options: {
    transports: string[];
    extraHeaders: Record<string, string>;
  }) => TestSocket;
};

function emitAck<T>(socket: TestSocket, event: string, payload: unknown): Promise<T> {
  return new Promise((resolve) => socket.emit(event, payload, (ack) => resolve(ack as T)));
}

async function connectHostCommandSocket(
  origin: string,
  pin: string,
  cookie: string,
): Promise<{ socket: TestSocket; navigationRevision: number }> {
  const socket = socketClient.io(origin, {
    transports: ["websocket"],
    extraHeaders: { cookie, origin },
  });
  try {
    await new Promise<void>((resolve, reject) => {
      socket.on("connect", resolve);
      socket.on("connect_error", reject);
    });
    const ack = await emitAck<HostHelloAck>(socket, SOCKET_EVENTS.HOST_HELLO, { pin });
    if (!ack.ok) throw new Error(`Host hello failed: ${ack.reason}`);
    return { socket, navigationRevision: ack.state.navigationRevision };
  } catch (error) {
    socket.disconnect();
    throw error;
  }
}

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
  await expect(host.getByText("Read-only review", { exact: true })).toHaveCount(0);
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
    await reloadDeck(host);
    const pin = await startSession(host);
    const sessionId = new URL(host.url()).searchParams.get("sessionId");
    if (!sessionId) throw new Error("Session ID missing");
    const player = await joinPlayer(browser, pin, "Silent Player");
    await host.getByRole("button", { name: "Start", exact: true }).click();
    await expect(player.getByRole("button", { name: "Option 1", exact: true })).toBeVisible();
    await host.getByRole("button", { name: "Next", exact: true }).click();
    await expect(player.getByRole("heading", { name: "Leaderboard" })).toBeVisible();
    await expect(player.getByText(/your score: 0\b/)).toBeVisible();
    expect((await readSession(host)).session?.navigationRevision).toBe(2);
    const attributions = await prisma.scoreAttribution.findMany({ where: { sessionId } });
    expect(attributions).toHaveLength(1);
    expect(attributions[0]?.points).toBe(0);
  } finally {
    await prisma.$disconnect();
  }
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
  await expect(secondPlayer.getByText("First slide", { exact: true })).toBeVisible();
  await expect(secondHost.getByText("First slide", { exact: true }).first()).toBeVisible();

  const origin = new URL(host.url()).origin;
  const cookie = (await host.context().cookies())
    .map((entry) => `${entry.name}=${entry.value}`)
    .join("; ");
  const firstCommand = await connectHostCommandSocket(origin, pin, cookie);
  let secondCommand: { socket: TestSocket; navigationRevision: number } | undefined;
  try {
    secondCommand = await connectHostCommandSocket(origin, pin, cookie);
    const navigationRevision = firstCommand.navigationRevision;
    expect(secondCommand.navigationRevision).toBe(navigationRevision);
    const acknowledgements = await Promise.all([
      firstCommand.socket,
      secondCommand.socket,
    ].map((socket) => emitAck<HostCommandAck>(socket, SOCKET_EVENTS.HOST_NAVIGATE, {
      commandId: crypto.randomUUID(),
      navigationRevision,
      target: { kind: "next" },
    })));
    expect(acknowledgements.filter((ack) => ack.ok)).toHaveLength(1);
    expect(acknowledgements.filter((ack) => !ack.ok && ack.reason === "stale_revision")).toHaveLength(1);
  } finally {
    firstCommand.socket.disconnect();
    secondCommand?.socket.disconnect();
  }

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

import { expect, test, type Page } from "@playwright/test";
import { PrismaClient } from "@prisma/client";
import {
  addGraphicSlide,
  createDeckWithSlide,
  registerHost,
  startSession,
} from "../support/test-utils";

async function addGraphic(host: Page, preset: "title" | "quote"): Promise<void> {
  await addGraphicSlide(host, preset);
}

test("classic and graphic content ignore legacy timers without question audio or automatic advance", async ({ browser }) => {
  test.setTimeout(120_000);
  const host = await registerHost(browser, "graphic-acceptance-content-timer");
  await createDeckWithSlide(host, "content", "Content timer acceptance", { legacyContent: true });
  await expect(host.getByRole("dialog")).toHaveCount(0);
  await expect(host.getByRole("spinbutton", { name: /Duration/ })).toHaveCount(0);
  await addGraphic(host, "title");
  await expect(host.getByRole("spinbutton", { name: /Duration/ })).toHaveCount(0);
  const deckId = new URL(host.url()).pathname.split("/").pop();
  if (!deckId) throw new Error("Missing content timer deck");
  const prisma = new PrismaClient();
  try {
    await prisma.slide.updateMany({ where: { deckId }, data: { timerSeconds: 5 } });
    await host.reload();
    await expect(host.getByRole("spinbutton", { name: /Duration/ })).toHaveCount(0);
    const pin = await startSession(host);
    const projector = await (await browser.newContext({ viewport: { width: 1366, height: 768 } })).newPage();
    await projector.addInitScript(() => {
      const played: string[] = [];
      Object.assign(window, { __contentAcceptanceAudio: played });
      const originalPlay = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, "play")?.value as (this: HTMLMediaElement) => Promise<void>;
      HTMLMediaElement.prototype.play = function (this: HTMLMediaElement) {
        played.push(this.src);
        return originalPlay.call(this);
      };
    });
    await projector.goto(`/s/${pin}`);
    const playedAudio = () => projector.evaluate(() =>
      (window as unknown as { __contentAcceptanceAudio: string[] }).__contentAcceptanceAudio,
    );
    await expect.poll(async () => (await playedAudio()).length).toBeGreaterThan(0);
    await projector.evaluate(() => {
      (window as unknown as { __contentAcceptanceAudio: string[] }).__contentAcceptanceAudio.length = 0;
    });

    await host.getByRole("button", { name: "Start", exact: true }).click();
    await host.waitForTimeout(5_500);
    let session = await prisma.gameSession.findFirst({ where: { pin, status: "running" } });
    expect(session).toMatchObject({ phase: "show", currentSlideIndex: 0, phaseEndsAt: null });

    await host.getByRole("button", { name: "Next", exact: true }).click();
    await expect(projector.locator("[data-element-id^='title-']")).toBeVisible();
    await host.waitForTimeout(5_500);
    session = await prisma.gameSession.findFirst({ where: { pin, status: "running" } });
    expect(session).toMatchObject({ phase: "show", currentSlideIndex: 1, phaseEndsAt: null });
    expect(await playedAudio()).toEqual([]);
    const sourceSlides = await prisma.slide.findMany({ where: { deckId }, orderBy: { position: "asc" } });
    expect(sourceSlides.map((slide) => slide.timerSeconds)).toEqual([5, 5]);
  } finally {
    await prisma.$disconnect();
  }
});

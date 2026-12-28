import { expect, test, type Page } from "@playwright/test";
import { PrismaClient } from "@prisma/client";
import { mkdir } from "node:fs/promises";
import { contentDataFromGraphic, contentGraphic } from "../../packages/shared/src/index.ts";
import { createDeckWithSlide, registerHost } from "../support/test-utils";

function deckId(page: Page): string {
  const id = new URL(page.url()).pathname.split("/").pop();
  if (!id) throw new Error("Deck id missing");
  return id;
}

test("V2 reads and selects in editor and thumbnails without mutation", async ({ browser }) => {
  test.setTimeout(120_000);
  const host = await registerHost(browser, "graphic-v2-readers", {
    viewport: { width: 1600, height: 900 },
    reducedMotion: "reduce",
  });
  await createDeckWithSlide(host, "content", "Graphic V2 readers", { legacyContent: true });
  await expect(host.getByRole("dialog")).toHaveCount(0);
  const id = deckId(host);
  const prisma = new PrismaClient();
  try {
    const deck = await prisma.deck.findUniqueOrThrow({
      where: { id },
      include: { slides: true },
    });
    const slide = deck.slides[0];
    if (!slide) throw new Error("Slide missing");
    const noted = host.waitForResponse((response) =>
      response.url().includes("decks.updateSpeakerNote") && response.ok(),
    );
    await host.locator("#speaker-note").fill("V2 private note");
    await noted;

    const preset = contentGraphic.createGraphicPreset("text-image", {
      labels: { title: "V2 title", text: "V2 body", imageAlt: "V2 image" },
      createId: (role) => role,
    });
    const graphic = contentGraphic.convertGraphicV1ToV2(preset);
    const title = graphic.elements.title;
    const image = graphic.elements.image;
    if (title?.kind !== "text" || image?.kind !== "image") throw new Error("V2 elements missing");
    title.rect = { x: 500, y: 350, width: 600, height: 120 };
    title.rotation = 45;
    image.rotation = 30;
    graphic.elementOrder = ["text", "image", "title"];
    graphic.readingOrder = ["title", "text", "image"];
    await prisma.slide.update({
      where: { id: slide.id },
      data: {
        data: contentDataFromGraphic(graphic),
        imageId: null,
      },
    });

    await host.reload();
    const writes: string[] = [];
    host.on("request", (request) => {
      if (request.url().includes("decks.updateSlide")) writes.push(request.url());
    });
    const titleElement = host.locator("[data-graphic-viewport='true'] [data-element-id='title']");
    const imageElement = host.locator("[data-graphic-viewport='true'] [data-element-id='image']");
    await expect(titleElement).toBeVisible();
    await expect(titleElement).toHaveAttribute("style", /rotate\(45deg\)/);
    await expect(titleElement).toHaveCSS("z-index", "2");
    await expect(imageElement).toHaveAttribute("style", /rotate\(30deg\)/);
    await expect(imageElement).toHaveCSS("z-index", "1");
    const planBox = await host.locator("[data-graphic-viewport='true']").boundingBox();
    const titleBox = await titleElement.boundingBox();
    if (!planBox || !titleBox) throw new Error("V2 geometry missing");
    expect(titleBox.x).toBeGreaterThanOrEqual(planBox.x - 2);
    expect(titleBox.y).toBeGreaterThanOrEqual(planBox.y - 2);
    expect(titleBox.x + titleBox.width).toBeLessThanOrEqual(planBox.x + planBox.width + 2);
    expect(titleBox.y + titleBox.height).toBeLessThanOrEqual(planBox.y + planBox.height + 2);
    const readingIds = await host.locator("[data-graphic-viewport='true'] [data-element-id]").evaluateAll(
      (elements) => elements.map((element) => element.getAttribute("data-element-id")),
    );
    expect(readingIds).toEqual(["title", "text", "image"]);
    const objectSelector = host.getByRole("combobox", { name: "Object to edit" });
    await expect(objectSelector).toBeVisible();
    await expect(host.locator("[data-gesture-id]").first()).toBeVisible();
    await objectSelector.selectOption("title");
    await expect(host.locator("[data-graphic-object-actions]:visible")).toHaveCount(1);
    await expect(host.locator("#speaker-note")).toHaveValue("V2 private note");

    const proofs = "test-results/content-graphic-acceptance/v2-readers";
    await mkdir(proofs, { recursive: true });
    await host.evaluate(() => document.fonts.ready.then(() => undefined));
    await host.screenshot({ path: `${proofs}/editor-16x9.png`, animations: "disabled" });
    await host.setViewportSize({ width: 1024, height: 768 });
    await expect.poll(async () => {
      const plan = await host.locator("[data-graphic-viewport='true']").boundingBox();
      return plan ? Math.abs(plan.width / plan.height - 16 / 9) < 0.02 : false;
    }).toBe(true);
    await host.screenshot({ path: `${proofs}/editor-4x3.png`, animations: "disabled" });
    await host.setViewportSize({ width: 1600, height: 900 });

    const row = host.locator(`[data-slide-row='${slide.id}']`).first();
    await expect(row).toContainText("V2 title");
    await expect(row.locator("[data-gesture-id]")).toHaveCount(0);
    await host.getByRole("button", { name: "Grid view", exact: true }).click();
    const tile = host.locator(`[data-grid-tile='${slide.id}']`);
    await expect(tile).toBeVisible();
    await expect(tile).toContainText("V2 title");
    await expect(tile.locator("[data-gesture-id]")).toHaveCount(0);
    await host.getByRole("button", { name: "Close grid view", exact: true }).click();
    expect(writes).toEqual([]);

    await host.getByRole("button", { name: "Present", exact: true }).click();
    await expect(host).toHaveURL(/\/host\/\d{6}\?sessionId=/);
    expect(await prisma.gameSession.count({ where: { deckId: id } })).toBe(1);
    const session = await prisma.gameSession.findFirstOrThrow({ where: { deckId: id } });
    const frozen = await prisma.sessionSlide.findUniqueOrThrow({
      where: { sessionId_id: { sessionId: session.id, id: slide.id } },
    });
    expect(frozen.imageId).toBeNull();
    expect(frozen.mediaId).toBeNull();
    expect(await prisma.sessionSlideMediaReference.count({ where: { sessionId: session.id } })).toBe(0);
  } finally {
    await prisma.$disconnect();
    await host.context().close();
  }
});

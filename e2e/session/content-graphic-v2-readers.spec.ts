import { expect, test, type Page } from "@playwright/test";
import { PrismaClient } from "@prisma/client";
import { contentDataFromGraphic, contentGraphic } from "../../packages/shared/src/index.ts";
import { createDeckWithSlide, registerHost } from "../support/test-utils";

function deckId(page: Page): string {
  const id = new URL(page.url()).pathname.split("/").pop();
  if (!id) throw new Error("Deck id missing");
  return id;
}

test("V2 reads in editor and thumbnails without editing, mutation, or launch", async ({ browser }) => {
  test.setTimeout(120_000);
  const host = await registerHost(browser, "graphic-v2-readers", {
    viewport: { width: 1440, height: 900 },
  });
  await createDeckWithSlide(host, "content", "Graphic V2 readers");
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
    const readingIds = await host.locator("[data-graphic-viewport='true'] [data-element-id]").evaluateAll(
      (elements) => elements.map((element) => element.getAttribute("data-element-id")),
    );
    expect(readingIds).toEqual(["title", "text", "image"]);
    await expect(host.getByText("This graphic uses a newer format. Reading is preserved, but editing and presenting are disabled.", { exact: true })).toBeVisible();
    await expect(host.locator("[data-gesture-id]")).toHaveCount(0);
    await expect(host.getByRole("combobox", { name: "Object to edit" })).toHaveCount(0);
    await expect(host.locator("#speaker-note")).toHaveValue("V2 private note");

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
    await expect(host.getByText("This graphic cannot be presented with the current media or format.", { exact: true })).toBeVisible();
    await expect(host).toHaveURL(new RegExp(`/presentations/${id}$`));
    expect(await prisma.gameSession.count({ where: { deckId: id } })).toBe(0);
  } finally {
    await prisma.$disconnect();
    await host.context().close();
  }
});

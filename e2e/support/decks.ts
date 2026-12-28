import { expect, type Page } from "@playwright/test";

import { randomUUID } from "node:crypto";
import { PrismaClient } from "@prisma/client";
import {
  contentDataFromGraphic,
  contentGraphic,
  type ContentSlideData,
} from "../../packages/shared/src/index";

export async function createDeck(host: Page, title: string): Promise<string> {
  await host.getByPlaceholder("New deck title").fill(title);
  await host.getByRole("button", { name: "Create deck", exact: true }).click();
  await expect(host).toHaveURL(/\/presentations\/[^/]+$/);
  const id = new URL(host.url()).pathname.split("/").pop();
  if (!id) throw new Error("Deck id missing");
  return id;
}

export async function seedContentSlide(
  deckId: string,
  data: ContentSlideData,
  imageId: string | null = null,
): Promise<string> {
  const prisma = new PrismaClient();
  try {
    const deck = await prisma.deck.findUniqueOrThrow({
      where: { id: deckId },
      include: { _count: { select: { slides: true } } },
    });
    const slide = await prisma.slide.create({
      data: {
        id: randomUUID(),
        deckId,
        position: deck._count.slides,
        type: "content",
        data,
        imageId,
        timerSeconds: null,
      },
    });
    return slide.id;
  } finally {
    await prisma.$disconnect();
  }
}

export async function reloadDeck(host: Page): Promise<void> {
  const read = host.waitForResponse((response) => response.url().includes("decks.get") && response.ok());
  await host.reload();
  await read;
  await expect(host.locator("main")).toBeVisible();
}

async function createSeededContentSlide(host: Page, deckId: string): Promise<void> {
  const graphic = contentGraphic.createGraphicV2("title", {
    labels: { title: "", subtitle: "" },
    createId: (role) => role,
  });
  await seedContentSlide(deckId, contentDataFromGraphic(graphic));
  await reloadDeck(host);
}

/** On /presentations: creates a deck with one slide of the given type (default data). */
export async function createDeckWithSlide(
  host: Page,
  type: string,
  title = "E2E deck",
  options?: { readonly legacyContent?: boolean },
): Promise<void> {
  const deckId = await createDeck(host, title);
  if (type === "content" && options?.legacyContent) {
    await createSeededContentSlide(host, deckId);
    return;
  }
  await host.getByRole("button", { name: "Add slide", exact: true }).click();
  const card = host.getByRole("dialog").locator(`button[data-slide-type="${type}"]`);
  await expect(card).toHaveAccessibleName(/^Add .+ slide$/);
  await card.click();
}

export async function addCanonicalContentSlide(host: Page): Promise<void> {
  await host.getByRole("button", { name: "Add slide", exact: true }).click();
  const dialog = host.getByRole("dialog");
  const created = host.waitForResponse((response) =>
    response.url().includes("decks.addSlide") && response.ok(),
  );
  await dialog.locator("button[data-slide-type='content']").click();
  await created;
  await expect(dialog).toHaveCount(0);
}

export function graphicSlideData(
  preset: "title" | "text-image" | "quote",
  overrides?: contentGraphic.GraphicV2Labels,
): ContentSlideData {
  const defaults: contentGraphic.GraphicV2Labels = preset === "quote"
    ? { quote: "Enter a memorable quote", attribution: "Quote author" }
    : preset === "title"
      ? { title: "Presentation title", subtitle: "Supporting subtitle" }
      : { title: "Presentation title", text: "Write your text here", imageAlt: "Presentation title" };
  const graphic = contentGraphic.createGraphicV2(preset, {
    labels: { ...defaults, ...overrides },
    createId: (role) => `${role}-${randomUUID()}`,
  });
  return contentDataFromGraphic(graphic);
}

export async function createDeckWithGraphicSlide(
  host: Page,
  preset: "title" | "text-image" | "quote",
  title = "E2E graphic deck",
  labels?: contentGraphic.GraphicV2Labels,
): Promise<void> {
  const deckId = await createDeck(host, title);
  const slideId = await seedContentSlide(deckId, graphicSlideData(preset, labels));
  await reloadDeck(host);
  await host.locator(`[data-slide-row="${slideId}"]`).click();
}

export async function addGraphicSlide(
  host: Page,
  preset: "title" | "text-image" | "quote",
): Promise<void> {
  const deckId = new URL(host.url()).pathname.split("/").pop();
  if (!deckId) throw new Error("Deck id missing");
  const slideId = await seedContentSlide(deckId, graphicSlideData(preset));
  await reloadDeck(host);
  await host.locator(`[data-slide-row="${slideId}"]`).click();
}

/** On /presentations: creates a deck with one pickanswer slide (default data) and returns. */
export async function createDeckWithQuiz(host: Page, title = "E2E deck"): Promise<void> {
  await createDeckWithSlide(host, "pickanswer", title);
  await expect(host.locator("h3").filter({ hasText: "New question" })).toBeVisible();
}

import { expect, test, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { contentDataFromGraphic, contentGraphic } from "../../packages/shared/src/index.ts";
import { createDeckWithSlide, joinPlayer, registerHost } from "../support/test-utils";

interface DeckSlide {
  id: string;
  version: number;
}

interface DeckResponse {
  id: string;
  structureVersion: number;
  slides: DeckSlide[];
}

interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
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

function cornerGraphic() {
  const base = contentGraphic.createGraphicPreset("title", {
    labels: { title: "TL", subtitle: "TR" },
    createId: (role) => `base-${role}`,
  });
  const template = base.elements["base-title"];
  if (!template || template.kind !== "text") throw new Error("Missing text template");
  const ids = ["marker-0", "marker-1", "marker-2", "marker-3"];
  const roles = ["title", "subtitle", "quote", "attribution"] as const;
  const labels = ["TL", "TR", "BL", "BR"];
  const rectangles = [
    { x: 0, y: 0, width: 200, height: 100 },
    { x: 1400, y: 0, width: 200, height: 100 },
    { x: 0, y: 800, width: 200, height: 100 },
    { x: 1400, y: 800, width: 200, height: 100 },
  ];
  const elements = Object.fromEntries(ids.map((id, index) => {
    const role = roles[index];
    const rect = rectangles[index];
    const label = labels[index];
    if (!role || !rect || !label) throw new Error(`Incomplete marker ${index}`);
    return [id, {
      ...template,
      id,
      role,
      rect,
      color: "#FFFFFF",
      paragraphs: contentGraphic.paragraphsFromText(label),
    }];
  }));
  return contentDataFromGraphic(contentGraphic.convertGraphicV1ToV2(contentGraphic.validateGraphic({
    ...base,
    background: "#112233",
    elements,
    elementOrder: ids,
  })));
}

async function addCornerGraphic(host: Page): Promise<string> {
  const deck = await readDeck(host);
  const cookies = await host.context().cookies();
  const cookie = cookies.map((entry) => `${entry.name}=${entry.value}`).join("; ");
  const response = await host.request.post("/api/trpc/decks.addSlide?batch=1", {
    headers: { cookie, "content-type": "application/json" },
    data: {
      "0": {
        json: {
          id: deck.id,
          type: "content",
          data: cornerGraphic(),
          imageId: null,
          structureVersion: deck.structureVersion,
          operationKey: randomUUID(),
        },
      },
    },
  });
  expect(response.ok()).toBeTruthy();
  const created = await readDeck(host);
  const slide = created.slides.at(-1);
  if (!slide) throw new Error("Missing corner graphic");
  return slide.id;
}

async function geometry(page: Page) {
  const plan = await page.locator("[data-graphic-viewport='true']").boundingBox();
  if (!plan) throw new Error("Missing graphic plan");
  const markers: Record<string, Rect> = {};
  for (let index = 0; index < 4; index += 1) {
    const rect = await page.locator(`[data-element-id='marker-${index}']`).boundingBox();
    if (!rect) throw new Error(`Missing marker ${index}`);
    markers[`marker-${index}`] = rect;
  }
  return { plan, markers };
}

function closeTo(actual: number, expected: number, tolerance = 1) {
  expect(Math.abs(actual - expected)).toBeLessThanOrEqual(tolerance);
}

async function expectPlan(page: Page, expected: Rect) {
  await expect.poll(async () => {
    const rect = await page.locator("[data-graphic-viewport='true']").boundingBox();
    if (!rect) return false;
    return ["x", "y", "width", "height"].every((key) =>
      Math.abs(rect[key as keyof Rect] - expected[key as keyof Rect]) <= 1,
    );
  }).toBe(true);
  const noScroll = await page.evaluate(() =>
    document.documentElement.scrollWidth <= window.innerWidth + 1 &&
    document.documentElement.scrollHeight <= window.innerHeight + 1,
  );
  expect(noScroll).toBe(true);
}

test("graphic editor and projector share edge-to-edge geometry and stable overlays", async ({ browser }) => {
  const viewport = { width: 1440, height: 900 };
  const host = await registerHost(browser, "graphic-viewport", { viewport });
  await createDeckWithSlide(host, "content", "Graphic viewport", { legacyContent: true });
  await expect(host.getByRole("dialog")).toHaveCount(0);
  const slideId = await addCornerGraphic(host);
  await host.reload();
  await host.locator(`[data-slide-row='${slideId}']`).click();
  await expect(host.locator("[data-element-id='marker-0']")).toBeVisible();

  const surface = await host.locator("[data-slide-stage-surface]").boundingBox();
  if (!surface) throw new Error("Missing editor surface");
  const surfaceStyle = await host.locator("[data-slide-stage-surface]").evaluate((element) => {
    const style = getComputedStyle(element);
    return { border: style.borderTopWidth, padding: style.padding };
  });
  expect(surfaceStyle).toEqual({ border: "1px", padding: "0px" });
  const editor = await geometry(host);
  const border = Number.parseFloat(surfaceStyle.border);
  closeTo(editor.plan.x, surface.x + border);
  closeTo(editor.plan.y, surface.y + border);
  closeTo(editor.plan.width, surface.width - 2 * border);
  closeTo(editor.plan.height, surface.height - 2 * border);

  await host.getByRole("button", { name: "Present", exact: true }).click();
  await expect(host).toHaveURL(/\/host\/\d{6}\?sessionId=/);
  const pin = new URL(host.url()).pathname.split("/").pop() ?? "";
  const projector = await (await browser.newContext({ viewport })).newPage();
  await projector.goto(`/s/${pin}`);
  await host.getByRole("button", { name: "Start", exact: true }).click();
  await host.getByRole("button", { name: "Next", exact: true }).click();
  await expect(projector.locator("[data-element-id='marker-0']")).toBeVisible();
  const layerStyle = await projector.locator("[data-projector-graphic-layer]").evaluate((element) => {
    const style = getComputedStyle(element);
    return { position: style.position, padding: style.padding, top: style.top, left: style.left };
  });
  expect(layerStyle).toEqual({ position: "absolute", padding: "0px", top: "0px", left: "0px" });

  const projected = await geometry(projector);
  for (let index = 0; index < 4; index += 1) {
    const id = `marker-${index}`;
    const expected = projected.markers[id];
    const actual = editor.markers[id];
    if (!expected || !actual) throw new Error(`Missing geometry for ${id}`);
    const scaleX = editor.plan.width / projected.plan.width;
    const scaleY = editor.plan.height / projected.plan.height;
    closeTo(actual.x, editor.plan.x + (expected.x - projected.plan.x) * scaleX);
    closeTo(actual.y, editor.plan.y + (expected.y - projected.plan.y) * scaleY);
    closeTo(actual.width, expected.width * scaleX);
    closeTo(actual.height, expected.height * scaleY);
  }

  const player = await joinPlayer(browser, pin, "Overlay");
  await expect(projector.getByTestId("connected-count")).toHaveText("1 player connected");
  await player.getByRole("button", { name: "Thumbs up", exact: true }).click();
  await expect(projector.getByTestId("projector-reactions").getByText("1", { exact: true })).toBeVisible();
  const afterOverlay = await geometry(projector);
  closeTo(afterOverlay.plan.x, projected.plan.x, 0.1);
  closeTo(afterOverlay.plan.y, projected.plan.y, 0.1);
  closeTo(afterOverlay.plan.width, projected.plan.width, 0.1);
  closeTo(afterOverlay.plan.height, projected.plan.height, 0.1);

  await projector.setViewportSize({ width: 1920, height: 1080 });
  await expectPlan(projector, { x: 0, y: 0, width: 1920, height: 1080 });
  await projector.setViewportSize({ width: 1024, height: 768 });
  await expectPlan(projector, { x: 0, y: 96, width: 1024, height: 576 });
  const topBand = await projector.evaluate(() => {
    const element = document.elementFromPoint(500, 20);
    return element ? getComputedStyle(element).backgroundColor : null;
  });
  expect(topBand).toBe("rgb(17, 34, 51)");
  await projector.setViewportSize({ width: 2560, height: 1080 });
  await expectPlan(projector, { x: 320, y: 0, width: 1920, height: 1080 });
  const sideBand = await projector.evaluate(() => {
    const element = document.elementFromPoint(10, 500);
    return element ? getComputedStyle(element).backgroundColor : null;
  });
  expect(sideBand).toBe("rgb(17, 34, 51)");

  await projector.setViewportSize(viewport);
  await projector.mouse.click(10, 10);
  await projector.evaluate(() => document.documentElement.requestFullscreen());
  await expect.poll(() => projector.evaluate(() => document.fullscreenElement !== null)).toBe(true);
  await expect.poll(async () => {
    const rect = await projector.locator("[data-graphic-viewport='true']").boundingBox();
    return rect !== null && Math.abs(rect.width / rect.height - 16 / 9) < 0.001;
  }).toBe(true);
  await projector.evaluate(() => document.exitFullscreen());
  await expect.poll(() => projector.evaluate(() => document.fullscreenElement === null)).toBe(true);
});

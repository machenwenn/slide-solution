import { expect, test, type Page } from "@playwright/test";
import { mkdir, writeFile } from "node:fs/promises";
import { clickSlideAction, createDeckWithSlide, registerHost } from "../support/test-utils";

async function addSlideOfType(host: Page, type: string): Promise<void> {
  await host.getByRole("button", { name: "Add slide", exact: true }).click();
  await host.getByRole("dialog").locator(`button[data-slide-type="${type}"]`).click();
  await expect(host.getByRole("dialog")).toHaveCount(0);
}

async function openSlideList(host: Page, width: number): Promise<void> {
  if (width >= 1200) return;
  if (width >= 900) {
    if (await host.locator("[data-slide-row]:visible").count() === 0) {
      await host.getByRole("button", { name: "Slides", exact: true }).click();
    }
    return;
  }
  const tab = host.locator("[data-mobile-view='slides']");
  if (await tab.getAttribute("aria-pressed") !== "true") await tab.click();
}

async function openStagePreview(host: Page, width: number): Promise<void> {
  if (width >= 900) return;
  const tab = host.locator("[data-mobile-view='preview']");
  if (await tab.getAttribute("aria-pressed") !== "true") await tab.click();
}

async function rowMetrics(row: ReturnType<Page["locator"]>) {
  return row.evaluate((element) => {
    const item = element.closest("li");
    const preview = element.querySelector("[data-slide-preview]");
    if (!(item instanceof HTMLLIElement) || !(preview instanceof HTMLElement)) {
      throw new Error("Thumbnail structure missing");
    }
    const rectangle = (node: Element) => {
      const rect = node.getBoundingClientRect();
      return {
        x: rect.x,
        y: rect.y,
        width: rect.width,
        height: rect.height,
        right: rect.right,
        bottom: rect.bottom,
      };
    };
    const style = getComputedStyle(preview);
    return {
      item: rectangle(item),
      button: rectangle(element),
      preview: rectangle(preview),
      radii: [style.borderTopLeftRadius, style.borderTopRightRadius, style.borderBottomRightRadius, style.borderBottomLeftRadius],
    };
  });
}

async function expectStageRadius(host: Page): Promise<string[]> {
  const radii = await host.locator("[data-slide-stage-surface]:visible").evaluate((element) => {
    const style = getComputedStyle(element);
    return [style.borderTopLeftRadius, style.borderTopRightRadius, style.borderBottomRightRadius, style.borderBottomLeftRadius];
  });
  expect(radii).toEqual(["2px", "2px", "2px", "2px"]);
  return radii;
}

test("thumbnail rectangles, radii, menus and narrow containers stay stable", async ({ browser }) => {
  test.setTimeout(180_000);
  const host = await registerHost(browser, "thumbnail-geometry", {
    viewport: { width: 1440, height: 900 },
    reducedMotion: "reduce",
  });
  await createDeckWithSlide(host, "content", "Thumbnail geometry", { legacyContent: true });
  await addSlideOfType(host, "truefalse");
  for (let index = 0; index < 21; index += 1) {
    await addSlideOfType(host, "opentext");
  }

  const viewports: Record<string, unknown>[] = [];
  await mkdir("test-results/editor-thumbnail-geometry", { recursive: true });
  for (const width of [2560, 1440, 1024, 390]) {
    await host.setViewportSize({ width, height: width === 390 ? 844 : width === 1024 ? 768 : 900 });
    await openStagePreview(host, width);
    const stageRadiiBefore = await expectStageRadius(host);
    await openSlideList(host, width);
    const rows = host.locator("[data-slide-row]:visible");
    await expect(rows).toHaveCount(24);
    const metrics = await rows.evaluateAll((elements) => elements.map((element) => {
      const item = element.closest("li");
      const preview = element.querySelector("[data-slide-preview]");
      if (!(item instanceof HTMLLIElement) || !(preview instanceof HTMLElement)) {
        throw new Error("Thumbnail structure missing");
      }
      const rectangle = (node: Element) => {
        const rect = node.getBoundingClientRect();
        return { x: rect.x, y: rect.y, width: rect.width, height: rect.height, right: rect.right, bottom: rect.bottom };
      };
      const style = getComputedStyle(preview);
      return {
        item: rectangle(item),
        button: rectangle(element),
        preview: rectangle(preview),
        radii: [style.borderTopLeftRadius, style.borderTopRightRadius, style.borderBottomRightRadius, style.borderBottomLeftRadius],
      };
    }));
    for (const metric of metrics) {
      for (const key of ["x", "y", "width", "height", "right", "bottom"] as const) {
        expect(Math.abs(metric.item[key] - metric.button[key])).toBeLessThanOrEqual(1);
        expect(Math.abs(metric.item[key] - metric.preview[key])).toBeLessThanOrEqual(1);
      }
      expect(Math.abs(metric.item.width - 192)).toBeLessThanOrEqual(1);
      expect(Math.abs(metric.item.height - 108)).toBeLessThanOrEqual(1);
      expect(metric.radii).toEqual(["2px", "2px", "2px", "2px"]);
    }
    expect(await host.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
    await host.screenshot({
      path: `test-results/editor-thumbnail-geometry/list-${width}.png`,
      animations: "disabled",
    });
    await host.getByRole("button", { name: "2. True or False", exact: true }).click();
    await openStagePreview(host, width);
    const stageRadiiAfter = await expectStageRadius(host);
    viewports.push({ width, stageRadiiBefore, stageRadiiAfter, rows: metrics });
  }

  await openSlideList(host, 390);
  const firstRow = host.locator("[data-slide-row]:visible").first();
  await firstRow.evaluate((element) => {
    const list = element.closest("ul");
    if (list instanceof HTMLUListElement) list.style.width = "150px";
  });
  const narrow = await rowMetrics(firstRow);
  expect(narrow.item.width).toBeLessThanOrEqual(150);
  expect(Math.abs(narrow.item.height - narrow.item.width * 9 / 16)).toBeLessThanOrEqual(1);
  expect(await host.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);

  const selectedBefore = await host.locator("[data-slide-row][aria-current='true']:visible").getAttribute("data-slide-row");
  const trigger = host.locator("[data-slide-actions]:visible").first();
  await trigger.click();
  await expect(host.locator("[data-slide-actions-menu]:visible")).toBeVisible();
  await host.keyboard.press("Escape");
  await expect(host.locator("[data-slide-actions-menu]")).toHaveCount(0);
  await expect(trigger).toBeFocused();
  expect(await host.locator("[data-slide-row][aria-current='true']:visible").getAttribute("data-slide-row")).toBe(selectedBefore);

  const moved = host.waitForResponse((response) => response.url().includes("decks.moveSlide") && response.ok());
  await clickSlideAction(host, "Down", 1);
  await moved;
  expect(await host.locator("[data-slide-row][aria-current='true']:visible").getAttribute("data-slide-row")).toBe(selectedBefore);

  await host.setViewportSize({ width: 1440, height: 900 });
  await host.getByRole("button", { name: "Grid view", exact: true }).click();
  const gridPreview = host.locator("[data-grid-tile] [data-slide-preview]").first();
  await expect(gridPreview).toHaveCSS("border-top-left-radius", "2px");
  const gridMaxWidth = await gridPreview.evaluate((element) => getComputedStyle(element.closest("li") ?? element).maxWidth);
  expect(gridMaxWidth).toBe("none");
  await writeFile(
    "test-results/editor-thumbnail-geometry/metrics.json",
    `${JSON.stringify({ viewports, narrow, gridMaxWidth }, null, 2)}\n`,
  );
});

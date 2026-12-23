import type { contentGraphic } from "@slide-solution/shared";
import { GRAPHIC_FONT_FAMILY } from "../components/content-graphic/render/shared";

type GraphicContentV1 = contentGraphic.GraphicContentV1;

const cache = new Map<string, Promise<readonly string[]>>();

export function graphicOverflowCacheKey(graphic: GraphicContentV1): string {
  return JSON.stringify({ graphic, fontFamily: GRAPHIC_FONT_FAMILY });
}

function overflow(element: HTMLElement): boolean {
  return element.scrollWidth > element.clientWidth + 1 || element.scrollHeight > element.clientHeight + 1;
}

async function measure(graphic: GraphicContentV1): Promise<readonly string[]> {
  if (typeof document === "undefined") return [];
  if ("fonts" in document) await document.fonts.ready;
  const root = document.createElement("div");
  root.setAttribute("aria-hidden", "true");
  root.style.cssText = "position:fixed;left:-100000px;top:0;width:1600px;height:900px;visibility:hidden;pointer-events:none;";
  const surface = document.createElement("div");
  surface.style.position = "relative";
  surface.style.width = "1600px";
  surface.style.height = "900px";
  surface.style.fontFamily = GRAPHIC_FONT_FAMILY;
  root.appendChild(surface);
  const elements = new Map<string, HTMLElement>();
  for (const id of graphic.elementOrder) {
    const element = graphic.elements[id];
    if (element?.kind !== "text") continue;
    const box = document.createElement("div");
    Object.assign(box.style, {
      position: "absolute",
      left: `${element.rect.x}px`,
      top: `${element.rect.y}px`,
      width: `${element.rect.width}px`,
      height: `${element.rect.height}px`,
      color: element.color,
      fontSize: `${element.fontSize}px`,
      lineHeight: String(element.lineHeight),
      textAlign: element.align,
      whiteSpace: "pre-wrap",
      overflowWrap: "anywhere",
      overflow: "visible",
    });
    for (const paragraph of element.paragraphs) {
      const paragraphNode = document.createElement("div");
      paragraphNode.style.minHeight = "1em";
      if (paragraph.segments.length === 0) {
        paragraphNode.appendChild(document.createElement("br"));
      } else {
        for (const segment of paragraph.segments) {
          const span = document.createElement("span");
          span.style.fontWeight = segment.bold ? "700" : "400";
          span.style.fontStyle = segment.italic ? "italic" : "normal";
          span.textContent = segment.text;
          paragraphNode.appendChild(span);
        }
      }
      box.appendChild(paragraphNode);
    }
    elements.set(id, box);
    surface.appendChild(box);
  }
  document.body.appendChild(root);
  try {
    await new Promise<void>((resolve) => {
      if (typeof requestAnimationFrame === "function") requestAnimationFrame(() => resolve());
      else setTimeout(resolve, 0);
    });
    return graphic.elementOrder.filter((id) => {
      const element = elements.get(id);
      return element ? overflow(element) : false;
    });
  } finally {
    root.remove();
  }
}

export function measureGraphicOverflow(graphic: GraphicContentV1): Promise<readonly string[]> {
  const key = graphicOverflowCacheKey(graphic);
  const existing = cache.get(key);
  if (existing) return existing;
  const pending = measure(graphic).catch((error: unknown) => {
    cache.delete(key);
    throw error;
  });
  cache.set(key, pending);
  return pending;
}

export function clearGraphicOverflowCache(): void {
  cache.clear();
}

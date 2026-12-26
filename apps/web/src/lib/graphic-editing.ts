import { contentGraphic } from "@slide-solution/shared";

type GraphicContentDocument = contentGraphic.GraphicContentDocument;
type GraphicRect = contentGraphic.GraphicRect;
type GraphicTextElement = contentGraphic.GraphicTextElement;

interface StyledText {
  readonly text: string;
  readonly bold: boolean;
  readonly italic: boolean;
}

export interface GraphicTextPatch {
  readonly text?: string;
  readonly fontSize?: number;
  readonly color?: string;
  readonly align?: GraphicTextElement["align"];
  readonly bold?: boolean;
  readonly italic?: boolean;
}

export function graphicElementText(element: GraphicTextElement): string {
  return element.paragraphs
    .map((paragraph) => paragraph.segments.map((segment) => segment.text).join(""))
    .join("\n");
}

function flattenedText(element: GraphicTextElement): StyledText[] {
  const result: StyledText[] = [];
  element.paragraphs.forEach((paragraph, paragraphIndex) => {
    for (const segment of paragraph.segments) {
      result.push({ text: segment.text, bold: segment.bold, italic: segment.italic });
    }
    if (paragraphIndex < element.paragraphs.length - 1) {
      result.push({ text: "\n", bold: false, italic: false });
    }
  });
  return result;
}

function styledSlice(parts: readonly StyledText[], start: number, end: number): StyledText[] {
  const result: StyledText[] = [];
  let offset = 0;
  for (const part of parts) {
    const partEnd = offset + part.text.length;
    const from = Math.max(start, offset);
    const to = Math.min(end, partEnd);
    if (from < to) {
      result.push({
        text: part.text.slice(from - offset, to - offset),
        bold: part.bold,
        italic: part.italic,
      });
    }
    offset = partEnd;
    if (offset >= end) break;
  }
  return result;
}

function styleAt(parts: readonly StyledText[], offset: number): Pick<StyledText, "bold" | "italic"> {
  let current = 0;
  let previous: Pick<StyledText, "bold" | "italic"> = { bold: false, italic: false };
  for (const part of parts) {
    if (offset === current) {
      return current === 0 ? { bold: part.bold, italic: part.italic } : previous;
    }
    if (offset > current && offset < current + part.text.length) {
      return { bold: part.bold, italic: part.italic };
    }
    previous = { bold: part.bold, italic: part.italic };
    current += part.text.length;
  }
  return previous;
}

function coalesce(parts: readonly StyledText[]): StyledText[] {
  const result: StyledText[] = [];
  for (const part of parts) {
    if (!part.text) continue;
    const previous = result[result.length - 1];
    if (previous?.bold === part.bold && previous.italic === part.italic) {
      result[result.length - 1] = { ...previous, text: previous.text + part.text };
    } else {
      result.push(part);
    }
  }
  return result;
}

function paragraphsFromStyled(parts: readonly StyledText[]): GraphicTextElement["paragraphs"] {
  const paragraphs: GraphicTextElement["paragraphs"] = [{ segments: [] }];
  for (const part of parts) {
    const lines = part.text.split("\n");
    lines.forEach((line, index) => {
      if (index > 0) paragraphs.push({ segments: [] });
      if (!line) return;
      const paragraph = paragraphs[paragraphs.length - 1];
      if (!paragraph) return;
      paragraph.segments.push({ text: line, bold: part.bold, italic: part.italic });
    });
  }
  return paragraphs;
}

export function replaceGraphicElementText(
  element: GraphicTextElement,
  text: string,
): GraphicTextElement {
  const previousText = graphicElementText(element);
  if (previousText === text) return element;
  const previous = flattenedText(element);
  let prefix = 0;
  while (prefix < previousText.length && prefix < text.length && previousText[prefix] === text[prefix]) {
    prefix += 1;
  }
  let suffix = 0;
  while (
    suffix < previousText.length - prefix &&
    suffix < text.length - prefix &&
    previousText[previousText.length - 1 - suffix] === text[text.length - 1 - suffix]
  ) {
    suffix += 1;
  }
  const inserted = text.slice(prefix, text.length - suffix);
  const insertedStyle = styleAt(previous, prefix);
  const combined = coalesce([
    ...styledSlice(previous, 0, prefix),
    { text: inserted, ...insertedStyle },
    ...styledSlice(previous, previousText.length - suffix, previousText.length),
  ]);
  return { ...element, paragraphs: paragraphsFromStyled(combined) };
}

export function styleGraphicElementRange(
  element: GraphicTextElement,
  start: number,
  end: number,
  style: Pick<GraphicTextPatch, "bold" | "italic">,
): GraphicTextElement {
  const text = graphicElementText(element);
  const from = Math.max(0, Math.min(text.length, Math.min(start, end)));
  const to = Math.max(0, Math.min(text.length, Math.max(start, end)));
  if (from === to) return element;
  const previous = flattenedText(element);
  const selected = styledSlice(previous, from, to).map((part) => ({
    ...part,
    bold: style.bold ?? part.bold,
    italic: style.italic ?? part.italic,
  }));
  return {
    ...element,
    paragraphs: paragraphsFromStyled(coalesce([
      ...styledSlice(previous, 0, from),
      ...selected,
      ...styledSlice(previous, to, text.length),
    ])),
  };
}

export function patchGraphicTextRange<T extends GraphicContentDocument>(
  graphic: T,
  elementId: string,
  start: number,
  end: number,
  style: Pick<GraphicTextPatch, "bold" | "italic">,
): T {
  const element = graphic.elements[elementId];
  if (element?.kind !== "text") throw new RangeError(`Unknown text element: ${elementId}`);
  return {
    ...graphic,
    elements: {
      ...graphic.elements,
      [elementId]: styleGraphicElementRange(element, start, end, style),
    },
  };
}

export function patchGraphicTextElement<T extends GraphicContentDocument>(
  graphic: T,
  elementId: string,
  patch: GraphicTextPatch,
): T {
  const element = graphic.elements[elementId];
  if (element?.kind !== "text") throw new RangeError(`Unknown text element: ${elementId}`);
  let next = patch.text === undefined ? element : replaceGraphicElementText(element, patch.text);
  if (patch.bold !== undefined || patch.italic !== undefined) {
    next = {
      ...next,
      paragraphs: next.paragraphs.map((paragraph) => ({
        segments: paragraph.segments.map((segment) => ({
          ...segment,
          bold: patch.bold ?? segment.bold,
          italic: patch.italic ?? segment.italic,
        })),
      })),
    };
  }
  return {
    ...graphic,
    elements: {
      ...graphic.elements,
      [elementId]: {
        ...next,
        fontSize: patch.fontSize ?? next.fontSize,
        color: patch.color ?? next.color,
        align: patch.align ?? next.align,
      },
    },
  };
}

export function patchGraphicRects<T extends GraphicContentDocument>(
  graphic: T,
  rectangles: Readonly<Record<string, GraphicRect>>,
): T {
  return {
    ...graphic,
    elements: Object.fromEntries(
      Object.entries(graphic.elements).map(([id, element]) => [
        id,
        rectangles[id] ? { ...element, rect: { ...rectangles[id] } } : element,
      ]),
    ),
  };
}

export function moveGraphicElementTo<T extends GraphicContentDocument>(
  graphic: T,
  elementId: string,
  rect: GraphicRect,
): T {
  const element = graphic.elements[elementId];
  if (!element) throw new RangeError(`Unknown graphic element: ${elementId}`);
  const constraints = contentGraphic.getElementConstraints(graphic, elementId);
  if (!constraints.groupId) return patchGraphicRects(graphic, { [elementId]: rect });
  const delta = { x: rect.x - element.rect.x, y: rect.y - element.rect.y };
  const rectangles = Object.fromEntries(
    graphic.elementOrder.flatMap((id) => {
      const candidate = graphic.elements[id];
      if (!candidate || contentGraphic.getElementConstraints(graphic, id).groupId !== constraints.groupId) {
        return [];
      }
      return [[id, {
        ...candidate.rect,
        x: candidate.rect.x + delta.x,
        y: candidate.rect.y + delta.y,
      }]];
    }),
  );
  return patchGraphicRects(graphic, rectangles);
}

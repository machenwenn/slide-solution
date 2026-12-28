import { contentGraphic } from "@slide-solution/shared";
import { createContentComposition } from "@slide-solution/shared/authoring";
import { describe, expect, it } from "vitest";
import { graphicInvitationPlacements } from "./graphic-invitations";

type GraphicV2 = ReturnType<typeof createContentComposition>;

function composition(layout: Parameters<typeof createContentComposition>[0] = "title-content"): GraphicV2 {
  return createContentComposition(layout, { createId: (role) => role });
}

function textElement(graphic: GraphicV2, id: string, text: string) {
  const template = graphic.elements.title;
  if (template?.kind !== "text") throw new Error("Missing text template");
  return {
    ...template,
    id,
    paragraphs: contentGraphic.paragraphsFromText(text),
  };
}

function addElement(graphic: GraphicV2, element: GraphicV2["elements"][string]): GraphicV2 {
  return contentGraphic.graphicContentV2Schema.parse({
    ...graphic,
    elements: { ...graphic.elements, [element.id]: element },
    elementOrder: [...graphic.elementOrder.filter((id) => id !== element.id), element.id],
    readingOrder: [...graphic.readingOrder.filter((id) => id !== element.id), element.id],
  });
}

describe("graphicInvitationPlacements", () => {
  it("follows reading order and includes empty text and image zones", () => {
    const placements = graphicInvitationPlacements(composition("text-image"));
    expect(placements.map((placement) => placement.id)).toEqual(["title", "text", "image"]);
    expect(placements.map((placement) => placement.kind)).toEqual(["text", "text", "image"]);
  });

  it("does not invite into zones that already have content", () => {
    const base = composition();
    const graphic = addElement(base, textElement(base, "title", "Existing title"));
    const placements = graphicInvitationPlacements(graphic);
    expect(placements.map((placement) => placement.id)).toEqual(["text"]);
  });

  it("keeps a visible superimposed object above an empty zone", () => {
    const base = composition();
    const visible = textElement(base, "visible", "Visible");
    const graphic = addElement(base, visible);
    const placements = graphicInvitationPlacements(graphic);
    expect(placements.map((placement) => placement.id)).toEqual(["text"]);
  });

  it("protects visible objects even when they are painted below the empty zone", () => {
    const base = composition();
    const visible = textElement(base, "visible", "Visible");
    const withVisible = addElement(base, visible);
    const graphic = contentGraphic.graphicContentV2Schema.parse({
      ...withVisible,
      elementOrder: ["visible", "title", "text"],
    });
    expect(graphicInvitationPlacements(graphic).map((placement) => placement.id)).toEqual(["text"]);
  });

  it("moves an invitation to a free candidate position when possible", () => {
    const base = composition();
    const visible = {
      ...textElement(base, "visible", "Visible"),
      rect: { x: 100, y: 70, width: 500, height: 130 },
    };
    const placements = graphicInvitationPlacements(addElement(base, visible));
    const title = placements.find((placement) => placement.id === "title");
    expect(title).toBeDefined();
    expect(title?.rect.x).toBeGreaterThan(600);
  });

  it("uses free positions around another selected object's handles", () => {
    const base = composition();
    const blocker = textElement(base, "blocker", "");
    const graphic = addElement(base, blocker);
    const placements = graphicInvitationPlacements(graphic, { selectedElementIds: ["blocker"], handleMargin: 8 });
    const title = placements.find((placement) => placement.id === "title")?.rect;
    const selected = placements.find((placement) => placement.id === "blocker")?.rect;
    expect(title).toBeDefined();
    expect(selected).toBeDefined();
    expect(placements.some((placement) => placement.id === "text")).toBe(true);
    if (!title || !selected) return;
    const intersects = title.x < selected.x + selected.width && title.x + title.width > selected.x &&
      title.y < selected.y + selected.height && title.y + title.height > selected.y;
    expect(intersects).toBe(false);
  });

  it("keeps a nearby empty subtitle available when the title is selected", () => {
    const base = composition("title-subtitle");
    const title = textElement(base, "title", "Existing title");
    const graphic = contentGraphic.graphicContentV2Schema.parse({
      ...base,
      elements: { ...base.elements, title },
    });
    const placements = graphicInvitationPlacements(graphic, { selectedElementIds: ["title"] });
    expect(placements.some((placement) => placement.id === "subtitle")).toBe(true);
  });

  it("hides an invitation only while its zone is being edited", () => {
    const graphic = composition();
    const editing = graphicInvitationPlacements(graphic, { editingElementId: "title" });
    expect(editing.some((placement) => placement.id === "title")).toBe(false);
    const restored = graphicInvitationPlacements(graphic, {
      selectedElementIds: ["title"],
      editingElementId: null,
    });
    expect(restored.some((placement) => placement.id === "title")).toBe(true);
  });

  it("does not stack invitations on identical empty zones", () => {
    const base = composition();
    const template = textElement(base, "overlapping", "");
    const overlapping = { ...template, rect: template.rect };
    const graphic = addElement(base, overlapping);
    const placements = graphicInvitationPlacements(graphic);
    const title = placements.find((placement) => placement.id === "title")?.rect;
    const other = placements.find((placement) => placement.id === "overlapping")?.rect;
    expect(title).toBeDefined();
    expect(other).toBeDefined();
    if (!title || !other) return;
    const intersects = title.x < other.x + other.width && title.x + title.width > other.x &&
      title.y < other.y + other.height && title.y + title.height > other.y;
    expect(intersects).toBe(false);
  });

  it("derives invitations only from existing elements", () => {
    const base = composition();
    const title = base.elements.title;
    if (!title) throw new Error("Missing title");
    const graphic = contentGraphic.graphicContentV2Schema.parse({
      ...base,
      elements: { title },
      elementOrder: ["title"],
      readingOrder: ["title"],
    });
    expect(graphicInvitationPlacements(graphic).map((placement) => placement.id)).toEqual(["title"]);
  });

  it("preserves element rotation for the invitation wrapper", () => {
    const base = composition();
    const title = base.elements.title;
    if (title?.kind !== "text") throw new Error("Missing title");
    const graphic = contentGraphic.graphicContentV2Schema.parse({
      ...base,
      elements: { ...base.elements, title: { ...title, rotation: 15 } },
    });
    expect(graphicInvitationPlacements(graphic).find((placement) => placement.id === "title")?.rotation).toBe(15);
  });
});

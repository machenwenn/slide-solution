import { t, type contentGraphic } from "@slide-solution/shared";
import { logicalRectToClient } from "./gestures/transformations";
import type { GestureRect, GestureViewport } from "./gestures/types";
import { graphicInvitationPlacements } from "./graphic-invitations";

const TEXT_LABEL_KEYS = {
  title: "editor.content_empty_title",
  subtitle: "editor.content_empty_subtitle",
  text: "editor.content_empty_text",
  quote: "editor.content_empty_quote",
  attribution: "editor.content_empty_attribution",
} as const;

export function GraphicEmptyInvitations({
  graphic,
  viewport,
  selectedElementIds,
  editingElementId,
  temporaryRects,
  temporaryRotations,
  onActivate,
}: {
  readonly graphic: contentGraphic.GraphicContentDocument;
  readonly viewport: GestureViewport;
  readonly selectedElementIds: readonly string[];
  readonly editingElementId: string | null;
  readonly temporaryRects?: Readonly<Record<string, GestureRect>>;
  readonly temporaryRotations?: Readonly<Record<string, number>>;
  readonly onActivate: (id: string, kind: "text" | "image") => void;
}) {
  const scaleX = viewport.content.width / viewport.logicalSize.width;
  const scaleY = viewport.content.height / viewport.logicalSize.height;
  const scale = Math.max(0.0001, Math.min(scaleX, scaleY));
  const placements = graphicInvitationPlacements(graphic, {
    selectedElementIds,
    editingElementId,
    temporaryRects,
    temporaryRotations,
    maxWidth: 280 / scale,
    maxHeight: 44 / scale,
    minWidth: 120 / scale,
    minHeight: 44 / scale,
    padding: 8 / scale,
    handleMargin: 24 / scale,
    rotationOffset: 32 / scale,
  });

  return placements.map((placement) => {
    const element = graphic.elements[placement.id];
    if (!element) return null;
    const label = element.kind === "image"
      ? t("editor.content_empty_image")
      : t(TEXT_LABEL_KEYS[element.role]);
    const elementClientRect = logicalRectToClient(viewport, placement.elementRect);
    return (
      <div
        key={placement.id}
        className="pointer-events-none fixed z-10"
        style={{
          left: elementClientRect.x,
          top: elementClientRect.y,
          width: elementClientRect.width,
          height: elementClientRect.height,
          transform: placement.rotation ? `rotate(${placement.rotation}deg)` : undefined,
          transformOrigin: "center",
        }}
      >
        <button
          type="button"
          data-graphic-invitation={placement.id}
          data-graphic-invitation-kind={placement.kind}
          aria-label={label}
          title={label}
          onPointerDown={(event) => event.stopPropagation()}
          onClick={(event) => {
            event.stopPropagation();
            onActivate(placement.id, placement.kind);
          }}
          className="pointer-events-auto absolute overflow-hidden text-ellipsis whitespace-nowrap rounded-control border border-primary bg-surface/95 px-3 text-sm text-ink shadow-sm transition-colors duration-fast hover:bg-primary-soft focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
          style={{
            left: (placement.rect.x - placement.elementRect.x) * scaleX,
            top: (placement.rect.y - placement.elementRect.y) * scaleY,
            width: placement.rect.width * scaleX,
            height: placement.rect.height * scaleY,
          }}
        >
          {label}
        </button>
      </div>
    );
  });
}

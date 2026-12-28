import { useEffect, useRef } from "react";
import type { contentGraphic } from "@slide-solution/shared";
import { graphicElementText } from "@/lib/graphic-editing";
import { GRAPHIC_FONT_FAMILY } from "./render/shared";
import { logicalRectToClient } from "./gestures/transformations";
import type { GestureRect, GestureViewport } from "./gestures/types";

export function GraphicStageTextEditor({
  element,
  rect,
  rotation,
  viewport,
  background,
  label,
  onChange,
  onClose,
  onNavigate,
}: {
  readonly element: contentGraphic.GraphicTextElement;
  readonly rect: GestureRect;
  readonly rotation: number;
  readonly viewport: GestureViewport;
  readonly background: string;
  readonly label: string;
  readonly onChange: (text: string) => void;
  readonly onClose: () => void;
  readonly onNavigate: (direction: -1 | 1) => boolean;
}) {
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const initialLengthRef = useRef(graphicElementText(element).length);
  const clientRect = logicalRectToClient(viewport, rect);
  const scale = viewport.content.width / viewport.logicalSize.width;

  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      const textarea = textareaRef.current;
      if (!textarea) return;
      textarea.focus();
      const end = initialLengthRef.current;
      textarea.setSelectionRange(end, end);
    });
    return () => cancelAnimationFrame(frame);
  }, [element.id]);

  return (
    <textarea
      ref={textareaRef}
      data-graphic-stage-text-input={element.id}
      aria-label={label}
      value={graphicElementText(element)}
      onChange={(event) => onChange(event.target.value)}
      onBlur={onClose}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing) return;
        if (event.key === "Tab") {
          if (onNavigate(event.shiftKey ? -1 : 1)) {
            event.preventDefault();
            event.stopPropagation();
          }
          return;
        }
        if (event.key !== "Escape") return;
        event.preventDefault();
        event.stopPropagation();
        onClose();
      }}
      onPointerDown={(event) => event.stopPropagation()}
      onClick={(event) => event.stopPropagation()}
      className="fixed z-30 box-border resize-none border-2 border-primary p-0 outline-none"
      style={{
        left: clientRect.x,
        top: clientRect.y,
        width: clientRect.width,
        height: clientRect.height,
        transform: rotation ? `rotate(${rotation}deg)` : undefined,
        transformOrigin: "center",
        background,
        color: element.color,
        fontFamily: GRAPHIC_FONT_FAMILY,
        fontSize: element.fontSize * scale,
        lineHeight: element.lineHeight,
        textAlign: element.align,
        whiteSpace: "pre-wrap",
        overflowWrap: "anywhere",
      }}
    />
  );
}

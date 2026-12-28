"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from "react";
import { createPortal } from "react-dom";
import { contentGraphic, currentGraphicDocument, t } from "@slide-solution/shared";
import { graphicRoleName, useGraphicEditor } from "@/lib/graphic-editor-context";
import { useDeckDraft } from "@/lib/deck-draft-context";
import { graphicElementText, patchGraphicRects, patchGraphicTextElement } from "@/lib/graphic-editing";
import type { EditorSlide } from "@/components/slides/types";
import { GraphicContentView } from "./GraphicContentView";
import { GraphicGestureOverlay } from "./gestures/GraphicGestureOverlay";
import { GraphicStageTextEditor } from "./GraphicStageTextEditor";
import { GraphicEmptyInvitations } from "./GraphicEmptyInvitations";
import type { GestureHandle, GestureRectangles, GestureRotations, GestureViewport } from "./gestures/types";
import { useGraphicCommit } from "./useGraphicCommit";

type GraphicContentDocument = contentGraphic.GraphicContentDocument;

interface OverlayGeometry {
  readonly slideId: string;
  readonly node: HTMLElement;
  readonly viewport: GestureViewport;
  readonly clipPath: string;
}

function rectField(graphic: GraphicContentDocument, elementId: string | null): string {
  if (!elementId) return "graphic:rects";
  const constraints = contentGraphic.getElementConstraints(graphic, elementId);
  return `graphic:${constraints.groupId ?? elementId}:rect`;
}

// Layout-phase invalidation must not warn during server rendering.
const useIsomorphicLayoutEffect =
  typeof window !== "undefined" ? useLayoutEffect : useEffect;

function sameGeometry(current: OverlayGeometry, next: OverlayGeometry): boolean {
  return (
    current.slideId === next.slideId &&
    current.node === next.node &&
    current.clipPath === next.clipPath &&
    JSON.stringify(current.viewport) === JSON.stringify(next.viewport)
  );
}

export function GraphicEditorStage({
  deckId,
  slide,
  workspaceRef,
  focusTitle = false,
  onFocusTitleHandled,
}: {
  deckId: string;
  slide: EditorSlide;
  workspaceRef?: RefObject<HTMLDivElement | null>;
  focusTitle?: boolean;
  onFocusTitleHandled?: () => void;
}) {
  const { stageData, commit } = useGraphicCommit(deckId, slide);
  const editor = useGraphicEditor();
  const { store } = useDeckDraft();
  const graphic = currentGraphicDocument(stageData.graphic);
  const containerRef = useRef<HTMLDivElement>(null);
  // Scoped ref to the renderer's real fitted viewport: the overlay measures
  // the exact node that projects hit targets, never a document-wide query
  // that could match a thumbnail viewport.
  const viewportRef = useRef<HTMLDivElement>(null);
  const [temporaryRects, setTemporaryRects] = useState<GestureRectangles | null>(null);
  const [temporaryRotations, setTemporaryRotations] = useState<GestureRotations | null>(null);
  const [stageEditingId, setStageEditingId] = useState<string | null>(null);
  const [geometry, setGeometry] = useState<OverlayGeometry | null>(null);
  const suspended = editor.suspended === true;
  const scopeId = `${deckId}:${slide.id}`;
  const selectionKey = editor.selectedElementIds.join("\u0000");
  const handledFocusRef = useRef<string | null>(null);

  useEffect(() => {
    const latestGraphic = (): contentGraphic.GraphicContentDocument | null => {
      const data = store.getSnapshot().slides[slide.id]?.data;
      return data?.type === "content" ? currentGraphicDocument(data.graphic) : null;
    };
    return editor.registerElementCommands(slide.id, {
      selectAll: () => {
        const current = latestGraphic();
        if (!current) return;
        const ids = current.elementOrder.filter((id) => current.elements[id]);
        editor.selectElements(ids, ids[ids.length - 1] ?? null);
      },
      duplicate: () => {
        const current = latestGraphic();
        if (!current || current.schemaVersion !== 2 || !editor.writesEnabled) return;
        const ids = [...new Set(editor.selectedElementIds.filter((id) => current.elements[id]))];
        if (ids.length === 0) return;
        const imageCount = Object.values(current.elements).filter((element) => element.kind === "image").length;
        const copiedImageCount = ids.filter((id) => current.elements[id]?.kind === "image").length;
        if (Object.keys(current.elements).length + ids.length > contentGraphic.GRAPHIC_ELEMENTS_MAX ||
          imageCount + copiedImageCount > contentGraphic.GRAPHIC_IMAGES_MAX) return;
        const result = contentGraphic.duplicateGraphicElements(
          current,
          ids,
          ids.map(() => crypto.randomUUID()),
        );
        commit(result.graphic, result.elementIds.map((id) => `graphic:${id}:duplicate`));
        editor.selectElements(result.elementIds, result.elementIds[result.elementIds.length - 1] ?? null);
      },
      remove: () => {
        const current = latestGraphic();
        if (!current || current.schemaVersion !== 2 || !editor.writesEnabled) return;
        const ids = [...new Set(editor.selectedElementIds.filter((id) => current.elements[id]))];
        if (ids.length === 0) return;
        const next = contentGraphic.deleteGraphicElements(current, ids);
        commit(next, ids.map((id) => `graphic:${id}:delete`));
        editor.selectElement(null);
      },
    });
  }, [commit, editor, slide.id, store]);

  // Changing the slide invalidates every measured value and any temporary
  // gesture rectangle in the layout phase, before the first paint of the
  // new document: the portal can never expose hit targets computed for the
  // previous slide, even when two graphics reuse the same element IDs.
  useIsomorphicLayoutEffect(() => {
    setTemporaryRects(null);
    setTemporaryRotations(null);
    setStageEditingId(null);
    setGeometry(null);
  }, [deckId, slide.id]);

  useEffect(() => {
    if (!focusTitle || !graphic || handledFocusRef.current === scopeId) return;
    const desktop = window.matchMedia("(min-width: 900px)").matches;
    const titleId = desktop && graphic.schemaVersion === 2
      ? graphic.readingOrder.find((id) => {
          const element = graphic.elements[id];
          return element?.kind === "text" && element.role === "title";
        })
      : undefined;
    if (!titleId) {
      handledFocusRef.current = scopeId;
      onFocusTitleHandled?.();
      return;
    }
    const frame = requestAnimationFrame(() => {
      handledFocusRef.current = scopeId;
      setStageEditingId(titleId);
      editor.editElement(titleId, { openProperties: false });
      onFocusTitleHandled?.();
    });
    return () => cancelAnimationFrame(frame);
  }, [editor, focusTitle, graphic, onFocusTitleHandled, scopeId]);

  useEffect(() => {
    if (!editor.editingElementId) setStageEditingId(null);
  }, [editor.editingElementId]);

  useEffect(() => {
    // While a layer above the editor owns input, no hit target may stay
    // live behind it and no incomplete gesture may survive.
    if (suspended) {
      setTemporaryRects(null);
      setTemporaryRotations(null);
      setStageEditingId(null);
      setGeometry(null);
      return;
    }
    let frame: number | null = null;
    let animationHandlers = 0;
    const update = () => {
      const element = viewportRef.current;
      const workspace = workspaceRef?.current;
      if (!element || !element.isConnected || !workspace || !workspace.isConnected) {
        setGeometry(null);
        return;
      }
      const rect = element.getBoundingClientRect();
      const workspaceRect = workspace.getBoundingClientRect();
      const visualViewport = window.visualViewport;
      const viewLeft = visualViewport?.offsetLeft ?? 0;
      const viewTop = visualViewport?.offsetTop ?? 0;
      const viewRight = viewLeft + (visualViewport?.width ?? window.innerWidth);
      const viewBottom = viewTop + (visualViewport?.height ?? window.innerHeight);
      const left = Math.max(workspaceRect.left, viewLeft);
      const top = Math.max(workspaceRect.top, viewTop);
      const right = Math.min(workspaceRect.right, viewRight);
      const bottom = Math.min(workspaceRect.bottom, viewBottom);
      if (rect.width <= 0 || rect.height <= 0 || right <= left || bottom <= top) {
        setGeometry(null);
        return;
      }
      const next: OverlayGeometry = {
        slideId: scopeId,
        node: element,
        viewport: {
          logicalSize: {
            width: contentGraphic.GRAPHIC_SURFACE_WIDTH,
            height: contentGraphic.GRAPHIC_SURFACE_HEIGHT,
          },
          content: {
            x: rect.left,
            y: rect.top,
            width: rect.width,
            height: rect.height,
          },
        },
        clipPath: `inset(${top}px ${window.innerWidth - right}px ${window.innerHeight - bottom}px ${left}px)`,
      };
      setGeometry((current) => (current && sameGeometry(current, next) ? current : next));
    };
    const schedule = () => {
      if (frame !== null) return;
      frame = requestAnimationFrame(() => {
        frame = null;
        update();
        if (animationHandlers > 0) schedule();
      });
    };
    const startTracking = () => {
      animationHandlers += 1;
      schedule();
    };
    const endTracking = () => {
      animationHandlers = Math.max(0, animationHandlers - 1);
      schedule();
    };
    schedule();
    const observer = new ResizeObserver(schedule);
    // Observe the actual rendered viewport in addition to the container and
    // its parent: a child can move or resize without any parent resize.
    const attach = () => {
      observer.disconnect();
      const container = containerRef.current;
      if (container) {
        observer.observe(container);
        if (container.parentElement) observer.observe(container.parentElement);
      }
      const viewport = viewportRef.current;
      if (viewport) observer.observe(viewport);
      const workspace = workspaceRef?.current;
      if (workspace) observer.observe(workspace);
    };
    attach();
    // The renderer can replace its viewport node without resizing the
    // container (remount, media retry, slide switch): re-attach and
    // remeasure on subtree changes so the measurement always targets the
    // live viewport node.
    const mutations = new MutationObserver(() => {
      attach();
      schedule();
    });
    const container = containerRef.current;
    if (container) mutations.observe(container, { childList: true, subtree: true });
    const visualViewport = window.visualViewport;
    window.addEventListener("resize", schedule);
    window.addEventListener("focus", schedule);
    document.addEventListener("scroll", schedule, true);
    visualViewport?.addEventListener("resize", schedule);
    visualViewport?.addEventListener("scroll", schedule);
    document.addEventListener("transitionrun", startTracking, true);
    document.addEventListener("animationstart", startTracking, true);
    document.addEventListener("transitionend", endTracking, true);
    document.addEventListener("transitioncancel", endTracking, true);
    document.addEventListener("animationend", endTracking, true);
    document.addEventListener("animationcancel", endTracking, true);
    return () => {
      if (frame !== null) cancelAnimationFrame(frame);
      observer.disconnect();
      mutations.disconnect();
      window.removeEventListener("resize", schedule);
      window.removeEventListener("focus", schedule);
      document.removeEventListener("scroll", schedule, true);
      visualViewport?.removeEventListener("resize", schedule);
      visualViewport?.removeEventListener("scroll", schedule);
      document.removeEventListener("transitionrun", startTracking, true);
      document.removeEventListener("animationstart", startTracking, true);
      document.removeEventListener("transitionend", endTracking, true);
      document.removeEventListener("transitioncancel", endTracking, true);
      document.removeEventListener("animationend", endTracking, true);
      document.removeEventListener("animationcancel", endTracking, true);
    };
  }, [scopeId, selectionKey, editor.primaryElementId, editor.editingElementId, suspended, workspaceRef]);

  const items = useMemo(() => {
    if (!graphic) return [];
    return contentGraphic.graphicHitTestOrder(graphic).reverse().flatMap((id) => {
      const element = graphic.elements[id];
      if (!element) return [];
      const constraints = contentGraphic.getElementConstraints(graphic, id);
      return [{
        id,
        rect: element.rect,
        zone: constraints.zone,
        minWidth: constraints.minWidth,
        minHeight: constraints.minHeight,
        maxWidth: contentGraphic.GRAPHIC_DIMENSION_LIMIT,
        maxHeight: contentGraphic.GRAPHIC_DIMENSION_LIMIT,
        groupId: constraints.groupId,
        coordinateLimit: contentGraphic.GRAPHIC_COORDINATE_LIMIT,
        rotation: temporaryRotations?.[id] ?? (graphic.schemaVersion === 2 ? graphic.elements[id]?.rotation ?? 0 : 0),
        operations: { ...constraints.operations, rotate: graphic.schemaVersion === 2 },
        hitTest: element.kind !== "text" || graphicElementText(element).trim().length > 0,
      }];
    });
  }, [graphic, temporaryRotations]);

  if (!graphic) {
    return <GraphicContentView data={stageData} imageId={slide.imageId} surface="editor" slideId={slide.id} className="h-full w-full" />;
  }

  const roleName = (id: string) => {
    const element = graphic.elements[id];
    return element ? graphicRoleName(element.role) : id;
  };
  const handleNames: Record<GestureHandle, string> = {
    nw: t("editor.graphic_handle_northwest"),
    n: t("editor.graphic_handle_north"),
    ne: t("editor.graphic_handle_northeast"),
    e: t("editor.graphic_handle_east"),
    se: t("editor.graphic_handle_southeast"),
    s: t("editor.graphic_handle_south"),
    sw: t("editor.graphic_handle_southwest"),
    w: t("editor.graphic_handle_west"),
  };
  const editingElement = editor.editingElementId ? graphic.elements[editor.editingElementId] : undefined;
  const editingTextElement = graphic.schemaVersion === 2 && editingElement?.kind === "text" &&
    stageEditingId === editingElement.id
    ? editingElement
    : null;
  // The geometry is only valid for the slide and viewport node it was
  // measured on; anything else keeps the portal closed.
  const overlay = geometry && geometry.slideId === scopeId && !suspended && typeof document !== "undefined" ? createPortal(
    <div
      data-graphic-editor-overlay
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 10,
        clipPath: geometry.clipPath,
        pointerEvents: "none",
      }}
    >
      {editingTextElement ? (
        <GraphicStageTextEditor
          key={editingTextElement.id}
          element={editingTextElement}
          rect={temporaryRects?.[editingTextElement.id] ?? editingTextElement.rect}
          rotation={temporaryRotations?.[editingTextElement.id] ?? (
            "rotation" in editingTextElement && typeof editingTextElement.rotation === "number"
              ? editingTextElement.rotation
              : 0
          )}
          viewport={geometry.viewport}
          background={graphic.background}
          label={roleName(editingTextElement.id)}
          onChange={(text) => {
            commit(
              patchGraphicTextElement(graphic, editingTextElement.id, { text }),
              [`graphic:${editingTextElement.id}:text`],
              false,
            );
          }}
          onClose={() => {
            setStageEditingId(null);
            editor.editElement(null);
          }}
          onNavigate={(direction) => {
            const order = graphic.schemaVersion === 2 ? graphic.readingOrder : graphic.elementOrder;
            const index = order.indexOf(editingTextElement.id);
            let targetIndex = index + direction;
            while (targetIndex >= 0 && targetIndex < order.length && !graphic.elements[order[targetIndex] ?? ""]) {
              targetIndex += direction;
            }
            const targetId = order[targetIndex];
            if (!targetId) return false;
            setStageEditingId(null);
            editor.editElement(null);
            editor.selectElement(targetId);
            requestAnimationFrame(() => {
              const target = Array.from(document.querySelectorAll<HTMLElement>("[data-gesture-id]"))
                .find((element) => element.dataset.gestureId === targetId);
              target?.focus();
            });
            return true;
          }}
        />
      ) : null}
      {editor.writesEnabled ? (
        <GraphicEmptyInvitations
          graphic={graphic}
          viewport={geometry.viewport}
          selectedElementIds={editor.selectedElementIds}
          editingElementId={editor.editingElementId}
          temporaryRects={temporaryRects ?? undefined}
          temporaryRotations={temporaryRotations ?? undefined}
          onActivate={(elementId, kind) => {
            if (kind === "image") {
              setStageEditingId(null);
              editor.openImagePicker(elementId);
            } else {
              setStageEditingId(graphic.schemaVersion === 2 ? elementId : null);
              editor.editElement(elementId, { openProperties: graphic.schemaVersion !== 2 });
            }
          }}
        />
      ) : null}
      <GraphicGestureOverlay
        items={items}
        selectedIds={editor.selectedElementIds}
        primaryId={editor.primaryElementId}
        editingId={editor.editingElementId}
        disabled={!editor.writesEnabled}
        viewport={geometry.viewport}
        labels={{
          background: t("editor.graphic_background"),
          element: (id) => t("editor.graphic_select_element", { element: roleName(id) }),
          edit: (id) => t("editor.graphic_edit_element", { element: roleName(id) }),
          resizeHandle: (handle) => t("editor.graphic_resize_corner", { corner: handleNames[handle] }),
          rotationHandle: (id) => t("editor.graphic_rotate_handle", { element: roleName(id) }),
        }}
        scopeId={scopeId}
        magnetismEnabled={graphic?.schemaVersion === 2 && editor.magnetismEnabled}
        onSelect={editor.selectElement}
        onSelectMany={editor.selectElements}
        onEscape={editor.escapeSelection}
        onPreview={(rectangles, rotations) => {
          setTemporaryRects(rectangles);
          setTemporaryRotations(rotations ?? null);
        }}
        onCancel={() => {
          setTemporaryRects(null);
          setTemporaryRotations(null);
        }}
        onEditRequest={(elementId) => {
          const element = graphic.elements[elementId];
          if (element?.kind === "image") {
            setStageEditingId(null);
            editor.openImagePicker(elementId);
            return;
          }
          const stage = graphic.schemaVersion === 2 && element?.kind === "text" &&
            graphicElementText(element).trim().length === 0;
          setStageEditingId(stage ? elementId : null);
          editor.editElement(elementId, { openProperties: !stage });
        }}
        onCommit={(gesture) => {
          setTemporaryRects(null);
          setTemporaryRotations(null);
          const fields = Object.keys(gesture.after).flatMap((id) => {
            const before = gesture.before[id];
            const after = gesture.after[id];
            return before && after && (before.x !== after.x || before.y !== after.y ||
              before.width !== after.width || before.height !== after.height)
              ? [rectField(graphic, id)]
              : [];
          });
          const rotationFields = Object.keys(gesture.afterRotations ?? {}).flatMap((id) =>
            gesture.beforeRotations?.[id] !== gesture.afterRotations?.[id]
              ? [`graphic:${id}:rotation`]
              : [],
          );
          const next = contentGraphic.patchGraphicRotations(
            patchGraphicRects(graphic, gesture.after),
            gesture.afterRotations ?? {},
          );
          commit(next, [...new Set([...fields, ...rotationFields])]);
        }}
      />
    </div>,
    document.body,
  ) : null;

  return (
    <div ref={containerRef} className="relative h-full min-h-0 w-full flex-1">
      <GraphicContentView
        data={stageData}
        imageId={slide.imageId}
        surface="editor"
        slideId={slide.id}
        temporaryRects={temporaryRects ?? undefined}
        temporaryRotations={temporaryRotations ?? undefined}
        viewportRef={viewportRef}
        className="h-full w-full"
      />
      {overlay}
    </div>
  );
}

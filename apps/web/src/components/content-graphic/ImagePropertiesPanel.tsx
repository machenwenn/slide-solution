"use client";

import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { currentGraphic, t, type contentGraphic } from "@slide-solution/shared";
import { Button, Input } from "@slide-solution/ui";
import { useDeckDraft } from "@/lib/deck-draft-context";
import { useGraphicEditor } from "@/lib/graphic-editor-context";
import { importResponseIsCurrent, patchGraphicImageElement } from "@/lib/graphic-import";
import type { EditorSlide } from "@/components/slides/types";
import { rememberGraphicMediaDescriptor } from "./media-resolver";
import type { useGraphicCommit } from "./useGraphicCommit";

type GraphicContentV1 = contentGraphic.GraphicContentV1;
type GraphicImageElement = contentGraphic.GraphicImageElement;
type GraphicPoint = contentGraphic.GraphicPoint;
type GraphicCommitState = ReturnType<typeof useGraphicCommit>;

interface ImportDescriptor {
  readonly assetId: string;
  readonly width: number;
  readonly height: number;
  readonly mime: string;
}

function errorMessage(code: string): string {
  if (code === "MEDIA_TOO_LARGE" || code === "MEDIA_PIXELS_EXCEEDED") return t("editor.graphic_import_too_large");
  if (code === "MEDIA_UNSUPPORTED_FORMAT" || code === "MEDIA_ANIMATED" || code === "MEDIA_DECODE_FAILED") {
    return t("editor.graphic_import_unsupported");
  }
  if (code === "MEDIA_QUOTA_EXCEEDED") return t("editor.graphic_import_quota");
  if (code === "MEDIA_RATE_LIMITED") return t("editor.graphic_import_rate_limited");
  if (code === "MEDIA_IMPORT_IN_PROGRESS") return t("editor.graphic_import_in_progress");
  if (code === "MEDIA_UNAUTHORIZED" || code === "MEDIA_NOT_FOUND") return t("editor.graphic_import_unauthorized");
  return t("editor.graphic_import_error");
}

function clampPoint(point: GraphicPoint): GraphicPoint {
  return {
    x: Math.min(1, Math.max(0, point.x)),
    y: Math.min(1, Math.max(0, point.y)),
  };
}

function FocalPointEditor({
  element,
  disabled,
  commitPatch,
}: {
  element: GraphicImageElement;
  disabled: boolean;
  commitPatch: (
    field: string,
    isolated: boolean,
    update: (current: GraphicContentV1, image: GraphicImageElement) => GraphicContentV1,
  ) => void;
}) {
  const editor = useGraphicEditor();
  const pointerId = useRef<number | null>(null);
  const displayedFocal = editor.focalPreview?.elementId === element.id
    ? editor.focalPreview.point
    : element.focal;
  const pointFromEvent = (event: ReactPointerEvent<HTMLDivElement>): GraphicPoint => {
    const rect = event.currentTarget.getBoundingClientRect();
    return clampPoint({
      x: (event.clientX - rect.left) / rect.width,
      y: (event.clientY - rect.top) / rect.height,
    });
  };
  const update = (point: GraphicPoint, commit: boolean) => {
    const next = clampPoint(point);
    if (!commit) {
      editor.previewFocal(element.id, next);
      return;
    }
    editor.previewFocal(element.id, null);
    commitPatch("focal", true, (current, image) => patchGraphicImageElement(current, image.id, { focal: next }));
  };
  const previewFocal = editor.previewFocal;
  useEffect(() => () => previewFocal(element.id, null), [previewFocal, element.id]);
  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="text-sm font-medium text-ink">{t("editor.graphic_focal_point")}</legend>
      <div
        role="group"
        tabIndex={disabled ? -1 : 0}
        aria-label={t("editor.graphic_focal_point")}
        aria-description={t("editor.graphic_focal_hint")}
        data-focal-point
        data-focal-value={`${displayedFocal.x},${displayedFocal.y}`}
        className="relative h-36 touch-none overflow-hidden rounded-control border border-line-strong bg-surface-muted focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"
        onPointerDown={(event) => {
          if (disabled || event.button !== 0) return;
          pointerId.current = event.pointerId;
          event.currentTarget.setPointerCapture(event.pointerId);
          update(pointFromEvent(event), false);
        }}
        onPointerMove={(event) => {
          if (pointerId.current === event.pointerId) update(pointFromEvent(event), false);
        }}
        onPointerUp={(event) => {
          if (pointerId.current !== event.pointerId) return;
          pointerId.current = null;
          update(pointFromEvent(event), true);
          if (event.currentTarget.hasPointerCapture(event.pointerId)) {
            event.currentTarget.releasePointerCapture(event.pointerId);
          }
        }}
        onPointerCancel={() => {
          pointerId.current = null;
          editor.previewFocal(element.id, null);
        }}
        onKeyDown={(event) => {
          if (disabled) return;
          const step = event.shiftKey ? 0.01 : 0.05;
          const point = { ...element.focal };
          if (event.key === "ArrowLeft") point.x -= step;
          else if (event.key === "ArrowRight") point.x += step;
          else if (event.key === "ArrowUp") point.y -= step;
          else if (event.key === "ArrowDown") point.y += step;
          else return;
          event.preventDefault();
          update(point, true);
        }}
      >
        <span
          data-focal-marker
          className="pointer-events-none absolute h-4 w-4 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-primary bg-surface shadow-card"
          style={{ left: `${displayedFocal.x * 100}%`, top: `${displayedFocal.y * 100}%` }}
        />
      </div>
      <p className="text-xs text-ink-muted">{t("editor.graphic_focal_hint")}</p>
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={disabled}
        onClick={() => update({ x: 0.5, y: 0.5 }, true)}
      >
        {t("editor.graphic_focal_reset")}
      </Button>
    </fieldset>
  );
}

export function ImagePropertiesPanel({
  deckId,
  slide,
  element,
  disabled,
  commit,
}: {
  deckId: string;
  slide: EditorSlide;
  element: GraphicImageElement;
  disabled: boolean;
  commit: GraphicCommitState["commit"];
}) {
  const editor = useGraphicEditor();
  const { store, history } = useDeckDraft();
  const [status, setStatus] = useState<"idle" | "loading" | "success" | "error">("idle");
  const [errorCode, setErrorCode] = useState<string | null>(null);
  const generation = useRef(0);
  const mounted = useRef(true);
  const target = useRef("");
  const abort = useRef<AbortController | null>(null);
  const file = useRef<File | null>(null);
  const operationKey = useRef("");
  const targetKey = `${slide.id}:${element.id}`;

  useEffect(() => {
    mounted.current = true;
    target.current = targetKey;
    return () => {
      mounted.current = false;
      generation.current += 1;
      abort.current?.abort();
    };
  }, [targetKey]);

  const latestImage = () => {
    const data = store.getSnapshot().slides[slide.id]?.data;
    if (data?.type !== "content") return null;
    const current = currentGraphic(data.graphic);
    const image = current?.elements[element.id];
    return current && image?.kind === "image" ? { graphic: current, image } : null;
  };
  const commitPatch = (
    field: string,
    isolated: boolean,
    update: (current: GraphicContentV1, image: GraphicImageElement) => GraphicContentV1,
    imageId?: string | null,
  ) => {
    const current = latestImage();
    if (!current) return;
    commit(
      update(current.graphic, current.image),
      [`graphic:${element.id}:${field}`],
      isolated,
      imageId,
    );
  };

  const startImport = async (selected?: File) => {
    if (selected) {
      file.current = selected;
      operationKey.current = crypto.randomUUID();
    }
    const currentFile = file.current;
    if (!currentFile || disabled) return;
    abort.current?.abort();
    const controller = new AbortController();
    abort.current = controller;
    const currentGeneration = ++generation.current;
    const currentTarget = target.current;
    const currentOperationKey = operationKey.current;
    setStatus("loading");
    setErrorCode(null);
    const form = new FormData();
    form.set("deckId", deckId);
    form.set("operationKey", currentOperationKey);
    form.set("file", currentFile);
    const operation = (async () => {
      try {
        const response = await fetch("/api/media", {
          method: "POST",
          credentials: "same-origin",
          body: form,
          signal: controller.signal,
        });
        const body = await response.json() as ImportDescriptor & {
          readonly error?: { readonly code?: string };
        };
        if (!response.ok) throw new Error(body.error?.code ?? "MEDIA_IMPORT_FAILED");
        if (!importResponseIsCurrent({
          mounted: mounted.current,
          generation: generation.current,
          currentGeneration,
          target: target.current,
          currentTarget,
        })) return;
        if (!rememberGraphicMediaDescriptor(body)) throw new Error("MEDIA_IMPORT_FAILED");
        const latest = latestImage();
        if (!latest) return;
        commitPatch(
          "assetId",
          true,
          (current, image) => patchGraphicImageElement(current, image.id, { assetId: body.assetId }),
          body.assetId,
        );
        if (mounted.current && generation.current === currentGeneration) setStatus("success");
      } catch (error) {
        if (controller.signal.aborted) return;
        if (mounted.current && generation.current === currentGeneration) {
          setStatus("error");
          setErrorCode(error instanceof Error ? error.message : "MEDIA_IMPORT_FAILED");
        }
      }
    })();
    await editor.trackOperation(operation);
  };

  return (
    <div className="flex flex-col gap-3">
      <label className="flex flex-col gap-1 text-sm">
        {element.assetId ? t("editor.graphic_replace_image") : t("editor.graphic_import_image")}
        <Input
          type="file"
          accept="image/png,image/jpeg,image/webp"
          data-import-image
          disabled={disabled}
          onChange={(event) => {
            const selected = event.target.files?.[0];
            event.target.value = "";
            if (selected) void startImport(selected);
          }}
        />
      </label>
      {status === "loading" && (
        <div role="status" className="flex items-center gap-2 text-sm text-ink-muted">
          <span>{t("editor.graphic_import_loading")}</span>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => {
              generation.current += 1;
              abort.current?.abort();
              setStatus("idle");
            }}
          >
            {t("editor.graphic_import_cancel")}
          </Button>
        </div>
      )}
      {status === "success" && <p role="status" className="text-sm text-success">{t("editor.graphic_import_success")}</p>}
      {status === "error" && (
        <div role="alert" className="flex flex-col gap-2 text-sm text-danger">
          <p>{errorMessage(errorCode ?? "MEDIA_IMPORT_FAILED")}</p>
          <Button type="button" variant="outline" size="sm" onClick={() => void startImport()}>
            {t("editor.graphic_import_retry")}
          </Button>
        </div>
      )}
      <label className="flex flex-col gap-1 text-sm">
        {t("editor.graphic_alt_text")}
        <Input
          value={element.alt}
          maxLength={500}
          disabled={disabled}
          data-image-alt
          onChange={(event) => {
            const alt = event.target.value;
            commitPatch("alt", false, (current, image) => patchGraphicImageElement(current, image.id, { alt }));
          }}
          onBlur={() => history.closeGroup()}
        />
      </label>
      <label className="flex flex-col gap-1 text-sm">
        {t("editor.graphic_fit")}
        <select
          value={element.fit}
          disabled={disabled}
          data-image-fit
          onChange={(event) => {
            const fit = event.target.value as GraphicImageElement["fit"];
            commitPatch("fit", true, (current, image) => patchGraphicImageElement(current, image.id, { fit }));
          }}
          className="rounded-control border border-line-strong bg-surface px-2 py-2 text-ink"
        >
          <option value="contain">{t("editor.graphic_fit_contain")}</option>
          <option value="cover">{t("editor.graphic_fit_cover")}</option>
        </select>
      </label>
      <FocalPointEditor element={element} disabled={disabled} commitPatch={commitPatch} />
    </div>
  );
}

"use client";

import { currentGraphic, t, type contentGraphic } from "@slide-solution/shared";
import { Button, Input } from "@slide-solution/ui";
import { useDeckDraft } from "@/lib/deck-draft-context";
import { useGraphicEditor } from "@/lib/graphic-editor-context";
import { patchGraphicImageElement } from "@/lib/graphic-import";
import type { EditorSlide } from "@/components/slides/types";
import { useGraphicImport } from "./useGraphicImport";
import type { useGraphicCommit } from "./useGraphicCommit";

type GraphicContentV1 = contentGraphic.GraphicContentV1;
type GraphicImageElement = contentGraphic.GraphicImageElement;
type GraphicCommitState = ReturnType<typeof useGraphicCommit>;

function errorMessage(code: string): string {
  if (
    code === "MEDIA_TOO_LARGE" ||
    code === "MEDIA_PIXELS_EXCEEDED" ||
    code === "MEDIA_ANIMATION_FRAMES_EXCEEDED"
  ) return t("editor.graphic_import_too_large");
  if (code === "MEDIA_UNSUPPORTED_FORMAT" || code === "MEDIA_ANIMATED" || code === "MEDIA_DECODE_FAILED") {
    return t("editor.graphic_import_unsupported");
  }
  if (code === "MEDIA_QUOTA_EXCEEDED") return t("editor.graphic_import_quota");
  if (code === "MEDIA_RATE_LIMITED") return t("editor.graphic_import_rate_limited");
  if (code === "MEDIA_IMPORT_IN_PROGRESS") return t("editor.graphic_import_in_progress");
  if (code === "MEDIA_UNAUTHORIZED" || code === "MEDIA_NOT_FOUND") return t("editor.graphic_import_unauthorized");
  return t("editor.graphic_import_error");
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
  const targetKey = `${slide.id}:${element.id}`;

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
  const { status, errorCode, startImport, cancelImport } = useGraphicImport({
    deckId,
    targetKey,
    cacheRequest: { surface: "editor", slideId: slide.id },
    disabled,
    trackOperation: editor.trackOperation,
    associate: (descriptor) => {
      const latest = latestImage();
      if (!latest) return false;
      commitPatch(
        "assetId",
        true,
        (current, image) => patchGraphicImageElement(current, image.id, {
          assetId: descriptor.assetId,
          focal: { x: 0.5, y: 0.5 },
        }),
        descriptor.assetId,
      );
      return true;
    },
  });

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
      {(element.assetId || slide.imageId) && (
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={disabled}
          data-remove-image
          onClick={() => {
            cancelImport();
            commitPatch(
              "assetId",
              true,
              (current, image) => patchGraphicImageElement(current, image.id, { assetId: null }),
              null,
            );
          }}
        >
          {t("editor.graphic_remove_image")}
        </Button>
      )}
      {status === "loading" && (
        <div role="status" className="flex items-center gap-2 text-sm text-ink-muted">
          <span>{t("editor.graphic_import_loading")}</span>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={cancelImport}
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
    </div>
  );
}

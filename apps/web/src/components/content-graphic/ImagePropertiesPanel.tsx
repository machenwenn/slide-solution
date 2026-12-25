"use client";

import { useCallback, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { currentGraphic, t, type contentGraphic } from "@slide-solution/shared";
import { Button, Input, useLocale } from "@slide-solution/ui";
import { MediaPickerDialog, requestMediaLibraryPage } from "@/components/media-picker";
import type {
  MediaPickerDescriptor,
  MediaPickerTexts,
  MediaPickerUpload,
} from "@/components/media-picker/types";
import { useDeckDraft } from "@/lib/deck-draft-context";
import { useGraphicEditor } from "@/lib/graphic-editor-context";
import {
  associateGraphicImage,
  patchGraphicImageElement,
  removeGraphicImage,
} from "@/lib/graphic-import";
import type { EditorSlide } from "@/components/slides/types";
import { rememberGraphicMediaDescriptor } from "./media-resolver";
import type { useGraphicCommit } from "./useGraphicCommit";

type GraphicContentV1 = contentGraphic.GraphicContentV1;
type GraphicImageElement = contentGraphic.GraphicImageElement;
type GraphicCommitState = ReturnType<typeof useGraphicCommit>;

function sizeLabel(bytes: number, locale: string): string {
  const value = new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }).format(bytes / 1024 / 1024);
  return `${value} ${t("editor.media_picker_size_unit")}`;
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
  const locale = useLocale();
  const { store, history } = useDeckDraft();
  const [pickerOpen, setPickerOpen] = useState(false);
  const targetKey = `${slide.id}:${element.id}`;
  const capabilities = editor.mediaCapabilities;
  const registerImagePicker = editor.registerImagePicker;
  const openPicker = useCallback(() => setPickerOpen(true), []);

  useEffect(() => registerImagePicker(element.id, openPicker), [
    element.id,
    openPicker,
    registerImagePicker,
  ]);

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

  const upload = async ({ file, operationKey, signal }: MediaPickerUpload): Promise<MediaPickerDescriptor> => {
    const form = new FormData();
    form.set("deckId", deckId);
    form.set("operationKey", operationKey);
    form.set("file", file);
    const response = await fetch("/api/media", {
      method: "POST",
      credentials: "same-origin",
      body: form,
      signal,
    });
    const body = await response.json() as MediaPickerDescriptor & {
      readonly error?: { readonly code?: string };
    };
    if (!response.ok) throw new Error(body.error?.code ?? "MEDIA_IMPORT_FAILED");
    const descriptor = {
      assetId: body.assetId,
      width: body.width,
      height: body.height,
      mime: body.mime,
    };
    if (!rememberGraphicMediaDescriptor(descriptor, { surface: "editor", slideId: slide.id })) {
      throw new Error("MEDIA_IMPORT_FAILED");
    }
    return descriptor;
  };

  const associate = (descriptor: MediaPickerDescriptor): Promise<void> => {
    if (disabled || !latestImage()) {
      return Promise.reject(new Error("MEDIA_OPERATION_CONFLICT"));
    }
    commitPatch(
      "assetId",
      true,
      (current, image) => associateGraphicImage(current, image.id, descriptor.assetId),
      descriptor.assetId,
    );
    return Promise.resolve();
  };

  const texts: MediaPickerTexts = {
    dialogTitle: t("editor.media_picker_title"),
    uploadTab: t("editor.media_picker_upload_tab"),
    libraryTab: t("editor.media_picker_library_tab"),
    close: t("editor.media_picker_close"),
    dropTitle: t("editor.media_picker_drop_title"),
    dropDescription: t("editor.media_picker_drop_description", {
      formats: t("editor.media_picker_formats"),
      size: sizeLabel(capabilities.maxInputBytes, locale),
    }),
    importing: t("editor.graphic_import_loading"),
    associating: t("editor.media_picker_associating"),
    cancel: t("editor.graphic_import_cancel"),
    retry: t("editor.graphic_import_retry"),
    uploadError: t("editor.graphic_import_error"),
    quota: t("editor.graphic_import_quota"),
    rateLimited: t("editor.graphic_import_rate_limited"),
    importInProgress: t("editor.graphic_import_in_progress"),
    unauthorized: t("editor.graphic_import_unauthorized"),
    multipleFiles: t("editor.media_picker_multiple_files"),
    invalidFile: t("editor.media_picker_invalid_file"),
    unsupportedFormat: t("editor.graphic_import_unsupported"),
    tooLarge: t("editor.graphic_import_too_large"),
    tooManyFrames: t("editor.media_picker_too_many_frames", {
      frames: capabilities.maxAnimationFrames,
    }),
    emptyLibrary: t("editor.media_picker_empty_library"),
    emptyLibraryAction: t("editor.media_picker_empty_library_action"),
    loadingLibrary: t("editor.media_picker_loading_library"),
    libraryError: t("editor.media_picker_library_error"),
    showMore: t("editor.media_picker_show_more"),
    endOfLibrary: t("editor.media_picker_end_of_library"),
    currentImage: t("editor.media_picker_current_image"),
    gifBadge: t("editor.media_picker_gif_badge"),
    imageUnavailable: t("editor.media_picker_image_unavailable"),
    retryImage: t("editor.media_picker_retry_image"),
    readOnlyNote: t("editor.media_picker_read_only"),
  };

  return (
    <>
      <div className="flex flex-col gap-3">
        <Button
          type="button"
          variant="primary"
          data-import-image
          onClick={openPicker}
        >
          {element.assetId ? t("editor.graphic_replace_image") : t("editor.graphic_import_image")}
        </Button>
        {(element.assetId || slide.imageId) && (
          <Button
            type="button"
            variant="secondary"
            disabled={disabled}
            data-remove-image
            icon={<svg aria-hidden="true" viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M5 7h14M9 7V4h6v3m-8 0 1 13h8l1-13" />
            </svg>}
            onClick={() => {
              commitPatch(
                "assetId",
                true,
                (current, image) => removeGraphicImage(current, image.id),
                null,
              );
            }}
          >
            {t("editor.graphic_remove_image")}
          </Button>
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
      {pickerOpen && createPortal(
        <MediaPickerDialog
          key={targetKey}
          texts={texts}
          capabilities={capabilities}
          currentAssetId={element.assetId}
          readOnly={disabled}
          onClose={() => setPickerOpen(false)}
          onUpload={upload}
          onAssociate={associate}
          onLoadLibrary={(cursor, signal) => requestMediaLibraryPage(fetch, cursor, signal)}
          getImageLabel={(image) => {
            const date = new Intl.DateTimeFormat(locale, {
              dateStyle: "medium",
              timeStyle: "short",
            }).format(new Date(image.createdAt));
            return t("editor.media_picker_image_label", {
              date,
              width: image.width,
              height: image.height,
              mime: image.mime.replace("image/", "").toUpperCase(),
            });
          }}
          getThumbnailUrl={(image, attempt) =>
            `/api/media/${encodeURIComponent(image.assetId)}?thumbnail=320&retry=${attempt}`}
          trackOperation={editor.trackOperation}
        />,
        document.body,
      )}
    </>
  );
}

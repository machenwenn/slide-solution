"use client";

import { useCallback } from "react";
import { t } from "@slide-solution/shared";
import { useLocale } from "@slide-solution/ui";
import type {
  MediaPickerDescriptor,
  MediaPickerImage,
  MediaPickerTexts,
  MediaPickerUpload,
} from "@/components/media-picker/types";
import { useGraphicEditor } from "@/lib/graphic-editor-context";
import { rememberGraphicMediaDescriptor } from "./media-resolver";

function sizeLabel(bytes: number, locale: string): string {
  const value = new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }).format(bytes / 1024 / 1024);
  return `${value} ${t("editor.media_picker_size_unit")}`;
}

export function useGraphicMediaPicker(deckId: string, slideId: string) {
  const editor = useGraphicEditor();
  const locale = useLocale();
  const capabilities = editor.mediaCapabilities;

  const upload = useCallback(async ({
    file,
    operationKey,
    signal,
  }: MediaPickerUpload): Promise<MediaPickerDescriptor> => {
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
    if (!rememberGraphicMediaDescriptor(descriptor, { surface: "editor", slideId })) {
      throw new Error("MEDIA_IMPORT_FAILED");
    }
    return descriptor;
  }, [deckId, slideId]);

  const texts: MediaPickerTexts = {
    dialogTitle: t("editor.media_picker_title"),
    addTitle: t("editor.media_picker_add_title"),
    replaceTitle: t("editor.media_picker_replace_title"),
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
    validating: t("editor.media_picker_validating"),
    cancel: t("editor.graphic_import_cancel"),
    retry: t("editor.graphic_import_retry"),
    select: t("editor.media_picker_select"),
    cancelSelection: t("editor.media_picker_cancel_selection"),
    stopUpload: t("editor.media_picker_stop_upload"),
    noSelection: t("editor.media_picker_no_selection"),
    localFile: t("editor.media_picker_local_file"),
    libraryImage: t("editor.media_picker_library_image"),
    selectionSummary: t("editor.media_picker_selection_summary"),
    selectionAnnounce: t("editor.media_picker_selection_announce"),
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

  const getImageLabel = useCallback((image: MediaPickerImage) => {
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
  }, [locale]);

  const getThumbnailUrl = useCallback((image: MediaPickerImage, attempt: number) =>
    `/api/media/${encodeURIComponent(image.assetId)}?thumbnail=320&retry=${attempt}`, []);

  return {
    capabilities,
    texts,
    upload,
    getImageLabel,
    getThumbnailUrl,
    trackOperation: editor.trackOperation,
  };
}

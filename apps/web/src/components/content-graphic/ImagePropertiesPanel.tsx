"use client";

import { useCallback, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { currentGraphicDocument, t, type contentGraphic } from "@slide-solution/shared";
import { Button, Input } from "@slide-solution/ui";
import { MediaPickerDialog, requestMediaLibraryPage } from "@/components/media-picker";
import type { MediaPickerDescriptor } from "@/components/media-picker/types";
import { useDeckDraft } from "@/lib/deck-draft-context";
import { useGraphicEditor } from "@/lib/graphic-editor-context";
import {
  associateGraphicImage,
  patchGraphicImageElement,
  removeGraphicImage,
} from "@/lib/graphic-import";
import type { EditorSlide } from "@/components/slides/types";
import type { useGraphicCommit } from "./useGraphicCommit";
import { useGraphicMediaPicker } from "./useGraphicMediaPicker";

type GraphicContentDocument = contentGraphic.GraphicContentDocument;
type GraphicImageElement = contentGraphic.GraphicImageElement;
type GraphicCommitState = ReturnType<typeof useGraphicCommit>;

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
  const mediaDisabled = disabled || !editor.mediaWritesEnabled;
  const { store, history } = useDeckDraft();
  const [pickerOpen, setPickerOpen] = useState(false);
  const targetKey = `${slide.id}:${element.id}`;
  const registerImagePicker = editor.registerImagePicker;
  const openPicker = useCallback(() => setPickerOpen(true), []);
  const {
    capabilities,
    texts,
    upload,
    getImageLabel,
    getThumbnailUrl,
    trackOperation,
  } = useGraphicMediaPicker(deckId, slide.id);

  useEffect(() => registerImagePicker(element.id, openPicker), [
    element.id,
    openPicker,
    registerImagePicker,
  ]);

  const latestImage = () => {
    const data = store.getSnapshot().slides[slide.id]?.data;
    if (data?.type !== "content") return null;
    const current = currentGraphicDocument(data.graphic);
    const image = current?.elements[element.id];
    return current && image?.kind === "image" ? { graphic: current, image } : null;
  };
  const commitPatch = (
    field: string,
    isolated: boolean,
    update: (current: GraphicContentDocument, image: GraphicImageElement) => GraphicContentDocument,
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

  const associate = (descriptor: MediaPickerDescriptor): Promise<void> => {
    if (mediaDisabled || !latestImage()) {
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
        {!disabled && mediaDisabled && (
          <p role="note" className="text-sm text-ink-muted">
            {t("editor.content_media_activation_required")}
          </p>
        )}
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
          readOnly={mediaDisabled}
          onClose={() => setPickerOpen(false)}
          onUpload={upload}
          onAssociate={associate}
          onLoadLibrary={(cursor, signal) => requestMediaLibraryPage(fetch, cursor, signal)}
          getImageLabel={getImageLabel}
          getThumbnailUrl={getThumbnailUrl}
          trackOperation={trackOperation}
        />,
        document.body,
      )}
    </>
  );
}

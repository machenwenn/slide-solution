"use client";

import { useId, useState } from "react";
import { createPortal } from "react-dom";
import {
  contentGraphic,
  currentGraphicDocument,
  t,
} from "@slide-solution/shared";
import { Button } from "@slide-solution/ui";
import { MediaPickerDialog, requestMediaLibraryPage } from "@/components/media-picker";
import type { MediaPickerDescriptor } from "@/components/media-picker/types";
import type { EditorSlide } from "@/components/slides/types";
import { useDeckDraft } from "@/lib/deck-draft-context";
import { useGraphicEditor } from "@/lib/graphic-editor-context";
import { useGraphicCommit } from "./useGraphicCommit";
import { useGraphicMediaPicker } from "./useGraphicMediaPicker";

export function GraphicObjectActions({
  deckId,
  slide,
  className,
}: {
  deckId: string;
  slide: EditorSlide;
  className?: string;
}) {
  const editor = useGraphicEditor();
  const { store } = useDeckDraft();
  const state = useGraphicCommit(deckId, slide);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [newImageId, setNewImageId] = useState<string | null>(null);
  const noteId = useId();
  const {
    capabilities,
    texts,
    upload,
    getImageLabel,
    getThumbnailUrl,
    trackOperation,
  } = useGraphicMediaPicker(deckId, slide.id);
  const graphic = currentGraphicDocument(state.data.graphic);
  if (!graphic || graphic.schemaVersion !== 2) return null;

  const disabled = !editor.writesEnabled;
  const elementCount = Object.keys(graphic.elements).length;
  const imageCount = Object.values(graphic.elements).filter((element) => element.kind === "image").length;
  const elementLimit = elementCount >= contentGraphic.GRAPHIC_ELEMENTS_MAX;
  const imageLimit = imageCount >= contentGraphic.GRAPHIC_IMAGES_MAX;
  const disabledReason = disabled
    ? t("editor.graphic_v2_editing_activation_required")
    : elementLimit
      ? t("editor.graphic_element_limit")
      : imageLimit
        ? t("editor.graphic_image_limit")
        : null;
  const selectedId = editor.selectedElementId;
  const selected = selectedId ? graphic.elements[selectedId] : undefined;

  const latestGraphic = (): contentGraphic.GraphicContentV2 | null => {
    const data = store.getSnapshot().slides[slide.id]?.data ?? state.data;
    if (data.type !== "content") return null;
    const current = currentGraphicDocument(data.graphic);
    return current?.schemaVersion === 2 ? current : null;
  };

  const addText = () => {
    const current = latestGraphic();
    if (!current || disabled || elementLimit) return;
    const elementId = crypto.randomUUID();
    const result = contentGraphic.insertGraphicText(current, elementId);
    state.commit(result.graphic, [`graphic:${elementId}:create`]);
    editor.selectElement(elementId);
    editor.editElement(elementId);
  };

  const addEmptyImage = () => {
    const current = latestGraphic();
    if (!current || disabled || elementLimit || imageLimit) return;
    const elementId = crypto.randomUUID();
    const result = contentGraphic.insertGraphicImage(current, elementId);
    state.commit(result.graphic, [`graphic:${elementId}:create`]);
    editor.selectElement(elementId);
    editor.openProperties();
  };

  const openImagePicker = () => {
    if (disabled || elementLimit || imageLimit) return;
    setNewImageId(crypto.randomUUID());
    setPickerOpen(true);
  };

  const closeImagePicker = () => {
    setPickerOpen(false);
    setNewImageId(null);
  };

  const associateImage = (descriptor: MediaPickerDescriptor): Promise<void> => {
    const elementId = newImageId;
    const current = latestGraphic();
    if (disabled || !elementId || !current) {
      return Promise.reject(new Error("MEDIA_OPERATION_CONFLICT"));
    }
    const result = contentGraphic.insertGraphicImage(current, elementId, descriptor);
    state.commit(result.graphic, [`graphic:${elementId}:create`]);
    editor.selectElement(elementId);
    editor.openProperties();
    return Promise.resolve();
  };

  const duplicate = () => {
    const current = latestGraphic();
    if (!current || !selectedId || disabled || elementLimit || (selected?.kind === "image" && imageLimit)) return;
    const elementId = crypto.randomUUID();
    const result = contentGraphic.duplicateGraphicElement(current, selectedId, elementId);
    state.commit(result.graphic, [`graphic:${elementId}:duplicate`]);
    editor.selectElement(elementId);
    editor.openProperties();
  };

  const remove = () => {
    const current = latestGraphic();
    if (!current || !selectedId || disabled) return;
    const next = contentGraphic.deleteGraphicElement(current, selectedId);
    state.commit(next, [`graphic:${selectedId}:delete`]);
    editor.selectElement(null);
  };

  return (
    <>
      <div
        role="toolbar"
        aria-label={t("editor.graphic_object_actions")}
        data-graphic-object-actions
        className={`flex flex-wrap items-center gap-2 ${className ?? ""}`}
      >
        <Button
          type="button"
          variant="outline"
          size="sm"
          data-add-graphic-text
          disabled={disabled || elementLimit}
          aria-describedby={disabledReason ? noteId : undefined}
          onClick={addText}
        >
          {t("editor.graphic_add_text")}
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          data-add-graphic-image
          disabled={disabled || elementLimit || imageLimit}
          aria-describedby={disabledReason ? noteId : undefined}
          onClick={openImagePicker}
        >
          {t("editor.graphic_add_image")}
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          data-add-graphic-empty-image
          disabled={disabled || elementLimit || imageLimit}
          aria-describedby={disabledReason ? noteId : undefined}
          onClick={addEmptyImage}
        >
          {t("editor.graphic_add_empty_image")}
        </Button>
        {selected && (
          <>
            <Button
              type="button"
              variant="outline"
              size="sm"
              data-duplicate-graphic-element
              disabled={disabled || elementLimit || (selected.kind === "image" && imageLimit)}
              aria-describedby={disabledReason ? noteId : undefined}
              onClick={duplicate}
            >
              {t("editor.graphic_duplicate_object")}
            </Button>
            <Button
              type="button"
              variant="destructive"
              size="sm"
              data-delete-graphic-element
              disabled={disabled}
              aria-describedby={disabled ? noteId : undefined}
              onClick={remove}
            >
              {t("editor.graphic_delete_object")}
            </Button>
          </>
        )}
      </div>
      {disabledReason && (
        <p id={noteId} role="note" className="text-xs text-ink-muted">{disabledReason}</p>
      )}
      {pickerOpen && createPortal(
        <MediaPickerDialog
          key={`${slide.id}:${newImageId ?? "new-image"}`}
          texts={texts}
          capabilities={capabilities}
          readOnly={disabled}
          onClose={closeImagePicker}
          onUpload={upload}
          onAssociate={associateImage}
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

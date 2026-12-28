"use client";

import { useState, type RefObject } from "react";
import {
  SLIDE_TYPES,
  slideCategory,
  slideTypeDesc,
  slideTypeName,
  t,
  type SlideCategory,
  type SlideTypeName,
} from "@slide-solution/shared";
import { Button, Dialog, DialogBody, DialogHeader, useLocale } from "@slide-solution/ui";
import { ContentLayoutPicker } from "@/components/content-graphic/ContentLayoutPicker";
import { SlideTypeIcon } from "@/components/slides/icons";
import type { AddSlideInput } from "./editor-types";

const CATEGORY_ORDER: readonly SlideCategory[] = ["quiz", "content", "interactive"];

function slideTypesByCategory(category: SlideCategory): readonly SlideTypeName[] {
  return SLIDE_TYPES.filter((st) => slideCategory(st) === category);
}

function categoryLabels(): Record<SlideCategory, string> {
  return {
    quiz: t("editor.group_quiz"),
    content: t("editor.group_content"),
    interactive: t("editor.group_interactive"),
  };
}

export function AddSlideModal({
  open,
  onClose,
  dialogRef,
  addSlide,
  id,
  contentWritesEnabled,
  onContentCreated,
}: {
  open: boolean;
  onClose: () => void;
  dialogRef: RefObject<HTMLDivElement | null>;
  addSlide: {
    isPending: boolean;
    isError: boolean;
    error: { message: string } | null;
    mutate: (v: AddSlideInput, opts?: { onSuccess?: (created: { id: string }) => void }) => void;
  };
  id: string;
  contentWritesEnabled: boolean;
  onContentCreated?: (slideId: string) => void;
}) {
  useLocale();
  const [graphicPickerOpen, setGraphicPickerOpen] = useState(false);
  const categoryLabelsMap = categoryLabels();
  if (!open) return null;
  return (
    <Dialog
      onClose={onClose}
      dialogRef={dialogRef}
      label={graphicPickerOpen ? t("editor.content_layouts_title") : t("editor.slide_types")}
      className="max-w-5xl"
    >
      <DialogHeader
        title={graphicPickerOpen ? t("editor.content_layouts") : t("editor.slide_types")}
        onClose={onClose}
        closeLabel={t("editor.close")}
      />
      <DialogBody>
        {addSlide.isError && (
          <p role="alert" className="mb-4 text-sm text-danger">
            {addSlide.error?.message ?? t("editor.add")}
          </p>
        )}
        {graphicPickerOpen ? (
          <ContentLayoutPicker
            disabled={!contentWritesEnabled}
            pending={addSlide.isPending}
            onBack={() => setGraphicPickerOpen(false)}
            onSelect={(contentLayout) => {
              addSlide.mutate({ id, type: "content", contentLayout });
            }}
          />
        ) : (
          <div className="grid grid-cols-1 gap-6 sm:grid-cols-2 xl:grid-cols-3">
            {CATEGORY_ORDER.map((category) => (
              <section key={category}>
                <h3 className="text-xs font-semibold uppercase tracking-wide text-ink-muted">
                  {categoryLabelsMap[category]}
                </h3>
                <ul className="mt-2 flex flex-col gap-2">
                  {slideTypesByCategory(category).map((st) => (
                    <li key={st} className="flex flex-col gap-2">
                      <button
                        type="button"
                        data-slide-type={st}
                        aria-label={t("editor.add_slide", { type: slideTypeName(st) })}
                        aria-describedby={`slide-type-desc-${st}`}
                        disabled={addSlide.isPending || (st === "content" && !contentWritesEnabled)}
                        onClick={() => {
                          if (st === "content") {
                            addSlide.mutate(
                              { id, type: st, contentLayout: "title-content" },
                              { onSuccess: (created) => onContentCreated?.(created.id) },
                            );
                          } else {
                            addSlide.mutate({ id, type: st });
                          }
                        }}
                        className="flex w-full flex-col gap-2 rounded-card border border-line bg-surface p-4 text-left transition-colors duration-fast hover:border-primary hover:bg-primary-soft focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:opacity-50"
                      >
                        <span className="flex items-center gap-2">
                          <SlideTypeIcon type={st} className="h-6 w-6 shrink-0 text-primary" />
                          <span className="font-semibold text-ink">{slideTypeName(st)}</span>
                        </span>
                        <span id={`slide-type-desc-${st}`} className="text-sm text-ink-muted">
                          {slideTypeDesc(st)}
                        </span>
                      </button>
                      {st === "content" && (
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          data-graphic-models
                          data-content-layouts
                          disabled={addSlide.isPending || !contentWritesEnabled}
                          onClick={() => setGraphicPickerOpen(true)}
                        >
                          {t("editor.content_layouts")}
                        </Button>
                      )}
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          </div>
        )}
      </DialogBody>
    </Dialog>
  );
}

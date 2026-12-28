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
import { Button, useLocale } from "@slide-solution/ui";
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
  graphicV2WritesEnabled,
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
  graphicV2WritesEnabled: boolean;
  onContentCreated?: (slideId: string) => void;
}) {
  useLocale();
  const [graphicPickerOpen, setGraphicPickerOpen] = useState(false);
  const categoryLabelsMap = categoryLabels();
  if (!open) return null;
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
      onClick={onClose}
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        className="flex max-h-[calc(100dvh-2rem)] w-full max-w-5xl flex-col overflow-hidden rounded-card border border-line bg-surface text-ink shadow-raised focus:outline-none"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label={graphicPickerOpen ? t("editor.content_layouts_title") : t("editor.slide_types")}
      >
        <div className="flex shrink-0 items-center justify-between border-b border-line px-6 py-4">
          <h2 className="text-sm font-semibold uppercase tracking-wide text-ink-muted">
            {graphicPickerOpen ? t("editor.content_layouts") : t("editor.slide_types")}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label={t("editor.close")}
            className="rounded-control border border-line-strong px-2 py-1 text-ink transition-colors duration-fast hover:bg-surface-muted"
          >
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth={2}
              strokeLinecap="round"
              className="h-4 w-4"
              aria-hidden="true"
            >
              <path d="M18 6L6 18" />
              <path d="M6 6l12 12" />
            </svg>
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-6 py-4">
          {addSlide.isError && (
            <p role="alert" className="mb-3 text-sm text-danger">
              {addSlide.error?.message ?? t("editor.add")}
            </p>
          )}
          {graphicPickerOpen ? (
            <ContentLayoutPicker
              disabled={!graphicV2WritesEnabled}
              pending={addSlide.isPending}
              onBack={() => setGraphicPickerOpen(false)}
              onSelect={(contentLayout) => {
                addSlide.mutate({ id, type: "content", contentLayout });
              }}
            />
          ) : (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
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
                          disabled={addSlide.isPending || (st === "content" && !graphicV2WritesEnabled)}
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
                          className="flex w-full flex-col gap-1 rounded-card border border-line bg-surface px-4 py-3 text-left transition-colors duration-fast hover:border-primary hover:bg-primary-soft focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:opacity-50"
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
                            data-graphic-models
                            data-content-layouts
                            disabled={addSlide.isPending || !graphicV2WritesEnabled}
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
        </div>
      </div>
    </div>
  );
}

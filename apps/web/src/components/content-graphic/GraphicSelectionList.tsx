"use client";

import { t } from "@slide-solution/shared";
import { graphicRoleName } from "@/lib/graphic-editor-context";
import type { GraphicContentDocument } from "./GraphicPropertiesPanel-types";

export function GraphicSelectionList({
  graphic,
  selectedIds,
  onToggle,
  onSelect,
}: {
  graphic: GraphicContentDocument;
  selectedIds: readonly string[];
  onToggle: (id: string) => void;
  onSelect: (id: string) => void;
}) {
  return (
    <div
      role="group"
      aria-label={t("editor.graphic_multiple_selection")}
      data-graphic-selection-list
      className="flex flex-col gap-1"
    >
      {graphic.elementOrder.map((id) => {
        const element = graphic.elements[id];
        if (!element) return null;
        const selected = selectedIds.includes(id);
        const name = graphicRoleName(element.role);
        return (
          <div
            key={id}
            data-graphic-selection-row={id}
            data-selected={selected ? "true" : "false"}
            className="flex min-h-11 items-center gap-2 rounded-control border border-line px-2"
          >
            <label className="flex h-11 w-11 shrink-0 items-center justify-center">
              <input
                type="checkbox"
                aria-label={name}
                data-graphic-selection-checkbox={id}
                checked={selected}
                onChange={() => onToggle(id)}
                onKeyDown={(event) => {
                  if (event.key !== "Enter") return;
                  event.preventDefault();
                  onToggle(id);
                }}
                className="h-5 w-5 accent-primary"
              />
            </label>
            <button
              type="button"
              data-graphic-selection-button={id}
              aria-pressed={selected}
              onClick={() => onSelect(id)}
              className="min-h-11 flex-1 text-left text-sm text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"
            >
              {name}
            </button>
          </div>
        );
      })}
    </div>
  );
}

import { useCallback, useRef, useState } from "react";
import { t } from "@slide-solution/shared";
import type { MobileView } from "@/components/editor/editor-types";

interface MobileViewCoordination {
  mobileView: MobileView;
  mobileViews: readonly { id: MobileView; label: string }[];
  selectView: (view: MobileView) => void;
  openGraphicProperties: () => void;
  exitSlidesView: () => void;
  getLastWorkView: () => Exclude<MobileView, "slides">;
}

/**
 * Coordinates the responsive mobile view state (<900px: one active view).
 *
 * Invariants:
 * - "slides" is a transient navigation view: selecting a slide or opening
 *   graphic properties always returns to the last work view (preview/edit/notes).
 * - lastWorkViewRef is private; external callers use exitSlidesView() or
 *   getLastWorkView() instead of reading the ref directly.
 * - selectView updates lastWorkViewRef for every non-slides view.
 */
export function useMobileViewCoordination(): MobileViewCoordination {
  const [mobileView, setMobileView] = useState<MobileView>("preview");
  const lastWorkViewRef = useRef<Exclude<MobileView, "slides">>("preview");

  const mobileViews: readonly { id: MobileView; label: string }[] = [
    { id: "slides", label: t("editor.view_slides") },
    { id: "preview", label: t("editor.view_preview") },
    { id: "edit", label: t("editor.view_edit") },
    { id: "notes", label: t("editor.view_notes") },
  ];

  const selectView = useCallback((view: MobileView) => {
    setMobileView(view);
    if (view !== "slides") lastWorkViewRef.current = view;
  }, []);

  const openGraphicProperties = useCallback(() => {
    setMobileView("edit");
    lastWorkViewRef.current = "edit";
  }, []);

  const exitSlidesView = useCallback(() => {
    setMobileView((current) =>
      current === "slides" ? lastWorkViewRef.current : current,
    );
  }, []);

  const getLastWorkView = useCallback(
    () => lastWorkViewRef.current,
    [],
  );

  return {
    mobileView,
    mobileViews,
    selectView,
    openGraphicProperties,
    exitSlidesView,
    getLastWorkView,
  };
}

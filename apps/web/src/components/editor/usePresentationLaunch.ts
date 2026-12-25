"use client";

import { useEffect, useRef, useState, type RefObject } from "react";
import { useRouter } from "next/navigation";
import { contentLaunchError, currentGraphic, t } from "@slide-solution/shared";
import { useDeckDraft } from "@/lib/deck-draft-context";
import { graphicRoleName } from "@/lib/graphic-editor-context";
import { measureGraphicOverflow } from "@/lib/graphic-overflow";
import { trpc } from "@/lib/trpc";
import type { DeckSlide, MobileView } from "./editor-types";

export function usePresentationLaunch({
  id,
  slides,
  structureVersionRef,
  mobileView,
  setMobileView,
  lastWorkViewRef,
  isMedium,
  pendingOperationsRef,
  waitForOperations,
  waitForCompositionEnd,
  waitForHistoryActions,
  hasPendingHistoryActions,
  showGraphicOverflow,
  openGraphicProperties,
  setSelectedId,
  focusSlideRow,
  setPresenting,
  setShowExitDialog,
}: {
  id: string;
  slides: DeckSlide[];
  structureVersionRef: RefObject<number>;
  mobileView: MobileView;
  setMobileView: (view: MobileView) => void;
  lastWorkViewRef: RefObject<Exclude<MobileView, "slides">>;
  isMedium: boolean;
  pendingOperationsRef: RefObject<Set<Promise<unknown>>>;
  waitForOperations: () => Promise<void>;
  waitForCompositionEnd: () => Promise<void>;
  waitForHistoryActions: () => Promise<void>;
  hasPendingHistoryActions: () => boolean;
  showGraphicOverflow: (slideId: string, elementId: string, ids: readonly string[]) => void;
  openGraphicProperties: () => void;
  setSelectedId: (id: string | null) => void;
  focusSlideRow: (id: string) => void;
  setPresenting: (presenting: boolean) => void;
  setShowExitDialog: (show: boolean) => void;
}) {
  const router = useRouter();
  const utils = trpc.useUtils();
  const { store, snapshot, history } = useDeckDraft();
  const createSession = trpc.sessions.create.useMutation();
  const launchingRef = useRef(false);
  const [launchError, setLaunchError] = useState<string | null>(null);

  const onPresent = async () => {
    if (launchingRef.current) return;
    launchingRef.current = true;
    setPresenting(true);
    setLaunchError(null);
    try {
      await waitForCompositionEnd();
      await waitForOperations();
      await waitForHistoryActions();
      const result = await store.flushAll();
      if (!result.ok) {
        if (result.firstProblemSlideId) {
          setSelectedId(result.firstProblemSlideId);
          if (mobileView === "slides") setMobileView(lastWorkViewRef.current);
          focusSlideRow(result.firstProblemSlideId);
        } else {
          document.getElementById("deck-title-input")?.focus();
        }
        setLaunchError(t("editor.launch_blocked"));
        return;
      }
      if (slides.length === 0) {
        setLaunchError(t("editor.launch_blocked"));
        return;
      }
      const fresh = store.getSnapshot();
      const launchDocument = store.getDocument();
      if (!launchDocument || launchDocument.slideOrder.length === 0) {
        setLaunchError(t("editor.launch_blocked"));
        return;
      }
      for (const slideId of launchDocument.slideOrder) {
        const slide = launchDocument.slides[slideId];
        if (!slide || slide.data.type !== "content") continue;
        const graphicError = contentLaunchError(slide.data, slide.imageId);
        if (graphicError) {
          setSelectedId(slideId);
          focusSlideRow(slideId);
          setLaunchError(t(graphicError === "image-required" ? "editor.graphic_image_required" : "editor.graphic_launch_unsupported"));
          return;
        }
      }
      for (const [index, slideId] of launchDocument.slideOrder.entries()) {
        const slide = launchDocument.slides[slideId];
        if (!slide || slide.data.type !== "content") continue;
        const graphic = currentGraphic(slide.data.graphic);
        if (!graphic) continue;
        const overflowIds = await measureGraphicOverflow(graphic);
        const elementId = overflowIds[0];
        if (!elementId) continue;
        const element = graphic.elements[elementId];
        showGraphicOverflow(slideId, elementId, overflowIds);
        setSelectedId(slideId);
        focusSlideRow(slideId);
        if (!isMedium) openGraphicProperties();
        setLaunchError(t("editor.graphic_overflow_launch", {
          element: element ? graphicRoleName(element.role) : elementId,
          position: index + 1,
        }));
        return;
      }
      const slideVersions = Object.fromEntries(
        launchDocument.slideOrder.map((slideId) => [slideId, fresh.slides[slideId]?.version ?? 0]),
      );
      try {
        const session = await createSession.mutateAsync({
          deckId: id,
          deckVersion: fresh.titleVersion,
          structureVersion: structureVersionRef.current,
          slideVersions,
        });
        router.push(`/host/${session.pin}`);
      } catch (error) {
        if ((error as { data?: { code?: string } })?.data?.code === "CONFLICT") {
          void utils.decks.get.invalidate({ id });
          setLaunchError(t("editor.launch_conflict"));
        } else if (error instanceof Error && error.message.includes("MEDIA_LAUNCH_UNAVAILABLE")) {
          setLaunchError(t("editor.media_launch_unavailable"));
        } else {
          setLaunchError(error instanceof Error ? error.message : t("editor.launch_error"));
        }
      }
    } finally {
      launchingRef.current = false;
      setPresenting(false);
    }
  };

  const onBack = async () => {
    if (!snapshot.dirty && pendingOperationsRef.current.size === 0 && !history.busy && !hasPendingHistoryActions()) {
      router.push("/presentations");
      return;
    }
    await waitForCompositionEnd();
    await waitForOperations();
    await waitForHistoryActions();
    const result = await store.flushAll();
    if (result.ok) router.push("/presentations");
    else setShowExitDialog(true);
  };

  const retryExit = async () => {
    const result = await store.flushAll();
    if (result.ok) router.push("/presentations");
  };

  const discardExit = () => router.push("/presentations");

  const fixExit = () => {
    setShowExitDialog(false);
    const result = snapshot.order.find((slideId) => {
      const status = snapshot.slides[slideId]?.status;
      return status === "error" || status === "conflict" || status === "invalid";
    });
    if (result) setSelectedId(result);
  };

  useEffect(() => {
    const handler = (event: BeforeUnloadEvent) => {
      if (store.getSnapshot().dirty || history.busy || pendingOperationsRef.current.size > 0 || hasPendingHistoryActions()) {
        event.preventDefault();
      }
    };
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, [store, history, pendingOperationsRef, hasPendingHistoryActions]);

  return { onPresent, onBack, launchError, retryExit, discardExit, fixExit };
}

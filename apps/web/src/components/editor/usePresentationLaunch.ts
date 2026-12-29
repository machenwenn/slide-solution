"use client";

import { useEffect, useRef, useState, type RefObject } from "react";
import { useRouter } from "next/navigation";
import { contentLaunchError, t } from "@slide-solution/shared";
import { useDeckDraft } from "@/lib/deck-draft-context";
import { trpc } from "@/lib/trpc";
import type { DeckSlide, MobileView } from "./editor-types";

export function usePresentationLaunch({
  id,
  slides,
  structureVersionRef,
  mobileView,
  exitSlidesView,
  pendingOperationsRef,
  waitForOperations,
  waitForCompositionEnd,
  waitForHistoryActions,
  hasPendingHistoryActions,
  setSelectedId,
  focusSlideRow,
  setPresenting,
  setShowExitDialog,
}: {
  id: string;
  slides: DeckSlide[];
  structureVersionRef: RefObject<number>;
  mobileView: MobileView;
  exitSlidesView: () => void;
  pendingOperationsRef: RefObject<Set<Promise<unknown>>>;
  waitForOperations: () => Promise<void>;
  waitForCompositionEnd: () => Promise<void>;
  waitForHistoryActions: () => Promise<void>;
  hasPendingHistoryActions: () => boolean;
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

  const onPresent = async (startSlideId?: string) => {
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
          if (mobileView === "slides") exitSlidesView();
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
      if (startSlideId && !launchDocument.slideOrder.includes(startSlideId)) {
        setLaunchError(t("editor.launch_slide_missing"));
        return;
      }
      for (const slideId of launchDocument.slideOrder) {
        const slide = launchDocument.slides[slideId];
        if (!slide || slide.data.type !== "content") continue;
        const graphicError = contentLaunchError(slide.data, slide.imageId);
        if (graphicError) {
          setSelectedId(slideId);
          focusSlideRow(slideId);
          setLaunchError(t("editor.graphic_launch_unsupported"));
          return;
        }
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
          startSlideId,
        });
        router.push(`/host/${session.pin}?sessionId=${encodeURIComponent(session.sessionId)}`);
      } catch (error) {
        if (error instanceof Error && error.message.includes("START_SLIDE_NOT_FOUND")) {
          setLaunchError(t("editor.launch_slide_missing"));
        } else if ((error as { data?: { code?: string } })?.data?.code === "CONFLICT") {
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

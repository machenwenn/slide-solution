"use client";

import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react";
import { t } from "@slide-solution/shared";
import { useDeckDraft } from "@/lib/deck-draft-context";
import { TITLE_KEY } from "@/lib/deck-draft-store";
import type { CommandEntry, CommandLabelKey } from "@/lib/editor-commands";
import { graphicModalInputTarget } from "@/lib/graphic-keyboard";

export function useEditorHistoryBindings({
  showAddModal,
  showExitDialog,
  presenting,
  onFollowSlide,
}: {
  showAddModal: boolean;
  showExitDialog: boolean;
  presenting: boolean;
  onFollowSlide: (slideId: string) => void;
}) {
  const { store, history } = useDeckDraft();
  const [historyNotice, setHistoryNotice] = useState<string | null>(null);
  const [historyAnnouncement, setHistoryAnnouncement] = useState("");
  const [modKeyLabel, setModKeyLabel] = useState("Ctrl");
  const [, notifyHistoryChange] = useReducer((value: number) => value + 1, 0);
  const historyActionQueueRef = useRef<Promise<void>>(Promise.resolve());
  const historyActionPendingRef = useRef(0);
  const composingRef = useRef(false);
  const compositionEndRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    if (/Mac|iPhone|iPad|iPod/.test(navigator.userAgent)) setModKeyLabel("⌘");
  }, []);

  useEffect(() => {
    history.setReplayErrorHandler(() => setHistoryNotice(t("editor.replay_failed")));
    return () => history.setReplayErrorHandler(undefined);
  }, [history]);

  const waitForCompositionEnd = useCallback(() => {
    if (!composingRef.current) return Promise.resolve();
    return new Promise<void>((resolve) => {
      compositionEndRef.current = resolve;
    });
  }, []);

  const waitForHistoryActions = useCallback(async () => {
    await historyActionQueueRef.current;
    await history.waitForIdle();
  }, [history]);

  const hasPendingHistoryActions = useCallback(() => historyActionPendingRef.current > 0, []);

  const compositionHandlers = useMemo(() => ({
    onCompositionStart: () => {
      composingRef.current = true;
      history.suspend();
    },
    onCompositionEnd: () => {
      composingRef.current = false;
      history.resume();
      compositionEndRef.current?.();
      compositionEndRef.current = null;
    },
    onPaste: () => {
      history.closeGroup();
    },
  }), [history]);

  const announceHistory = (actionKey: "editor.undo" | "editor.redo", labelKey: CommandLabelKey | null) => {
    setHistoryAnnouncement(labelKey ? `${t(actionKey)} — ${t(labelKey)}` : t(actionKey));
  };

  const followEntry = (entry: CommandEntry) => {
    if (entry.entityId === TITLE_KEY) {
      document.getElementById("deck-title-input")?.focus();
      return;
    }
    const resolved = history.resolveEntity(entry.entityId);
    if (!store.getSnapshot().slides[resolved]) return;
    onFollowSlide(resolved);
  };

  const queueHistoryAction = (action: () => Promise<void>): Promise<void> => {
    historyActionPendingRef.current += 1;
    const run = historyActionQueueRef.current.then(action, action);
    historyActionQueueRef.current = run.then(() => undefined, () => undefined).finally(() => {
      historyActionPendingRef.current -= 1;
    });
    return run;
  };

  const onUndo = () => queueHistoryAction(async () => {
    await history.waitForIdle();
    const entry = await history.undo();
    notifyHistoryChange();
    if (!entry) return;
    announceHistory("editor.undo", entry.labelKey);
    followEntry(entry);
  });

  const onRedo = () => queueHistoryAction(async () => {
    await history.waitForIdle();
    const entry = await history.redo();
    notifyHistoryChange();
    if (!entry) return;
    announceHistory("editor.redo", entry.labelKey);
    followEntry(entry);
  });

  const undoTooltip = `${t("editor.undo")} (${modKeyLabel}+Z)${
    history.undoLabelKey ? ` — ${t(history.undoLabelKey)}` : ""
  }`;
  const redoTooltip = `${t("editor.redo")} (${modKeyLabel}+Shift+Z)${
    history.redoLabelKey ? ` — ${t(history.redoLabelKey)}` : ""
  }`;

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.repeat || composingRef.current) return;
      if (graphicModalInputTarget(event.target)) return;
      if (showAddModal || showExitDialog || presenting) return;
      if (!(event.ctrlKey || event.metaKey)) return;
      const key = event.key.toLowerCase();
      if (key === "z" && !event.shiftKey) {
        event.preventDefault();
        void onUndo();
      } else if ((key === "z" && event.shiftKey) || key === "y") {
        event.preventDefault();
        void onRedo();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  });

  return {
    notifyHistoryChange,
    waitForCompositionEnd,
    waitForHistoryActions,
    hasPendingHistoryActions,
    compositionHandlers,
    onUndo,
    onRedo,
    undoTooltip,
    redoTooltip,
    historyNotice,
    setHistoryNotice,
    historyAnnouncement,
  };
}

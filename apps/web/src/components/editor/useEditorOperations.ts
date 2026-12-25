"use client";

import { useCallback, useRef } from "react";
import { useDeckDraft } from "@/lib/deck-draft-context";

export function useEditorOperations() {
  const { history } = useDeckDraft();
  const pendingOperationsRef = useRef<Set<Promise<unknown>>>(new Set());

  const trackOperation = useCallback(<T,>(promise: Promise<T>): Promise<T | null> => {
    history.closeGroup();
    const tracked = promise.then(
      (value) => value,
      () => null,
    );
    pendingOperationsRef.current.add(tracked);
    void tracked.finally(() => {
      pendingOperationsRef.current.delete(tracked);
    });
    return tracked;
  }, [history]);

  const waitForOperations = useCallback(async () => {
    while (pendingOperationsRef.current.size > 0) {
      await Promise.all([...pendingOperationsRef.current]);
    }
  }, []);

  return { pendingOperationsRef, trackOperation, waitForOperations };
}

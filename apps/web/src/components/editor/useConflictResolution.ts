import { useCallback, useMemo } from "react";
import { t } from "@slide-solution/shared";
import { TITLE_KEY } from "@/lib/deck-draft-store";
import { toSlideDraftInputs, useDeckDraft } from "@/lib/deck-draft-context";
import { trpc } from "@/lib/trpc";
import type { DeckDraftSnapshot, SlideDraftState } from "@/lib/deck-draft-store";
import type { CommandHistory } from "@/lib/editor-commands";

interface ConflictResolutionOptions {
  deckId: string;
  snapshot: DeckDraftSnapshot;
  history: CommandHistory;
  setHistoryNotice: (notice: string) => void;
}

interface ConflictResolution {
  problemId: string | null;
  problem: SlideDraftState | null;
  titleConflict: boolean;
  titleError: string | null;
  reloadConflictedSlide: (slideId: string) => Promise<void>;
  reloadConflictedTitle: () => Promise<void>;
  retrySlide: (slideId: string) => void;
  retryTitle: () => void;
}

/**
 * Detects slides or title with save problems (error/conflict) and provides
 * explicit reload actions that resync from the server and invalidate
 * incompatible history entries.
 *
 * Invariants:
 * - A conflict reload replaces the local draft with the server version for
 *   the targeted entity only; other entities' drafts are preserved.
 * - History entries incompatible with the server version are invalidated
 *   and the user is informed via setHistoryNotice.
 */
export function useConflictResolution({
  deckId,
  snapshot,
  history,
  setHistoryNotice,
}: ConflictResolutionOptions): ConflictResolution {
  const utils = trpc.useUtils();
  const { store } = useDeckDraft();

  const problemId = useMemo(
    () =>
      snapshot.order.find((sid) => {
        const status = snapshot.slides[sid]?.status;
        return status === "error" || status === "conflict";
      }) ?? null,
    [snapshot.order, snapshot.slides],
  );
  const problem = problemId ? snapshot.slides[problemId] ?? null : null;

  const reloadConflictedSlide = useCallback(
    async (slideId: string) => {
      const fresh = await utils.decks.get.fetch({ id: deckId });
      store.syncFromServer({
        title: fresh.title,
        titleVersion: fresh.version,
        slides: toSlideDraftInputs(fresh.slides),
        forceSlideIds: [slideId],
      });
      history.invalidateEntity(slideId);
      setHistoryNotice(t("editor.history_invalidated"));
    },
    [deckId, utils, store, history, setHistoryNotice],
  );

  const reloadConflictedTitle = useCallback(async () => {
    const fresh = await utils.decks.get.fetch({ id: deckId });
    store.syncFromServer({
      title: fresh.title,
      titleVersion: fresh.version,
      slides: toSlideDraftInputs(fresh.slides),
      forceSlideIds: [TITLE_KEY],
    });
    history.invalidateEntity(TITLE_KEY);
    setHistoryNotice(t("editor.history_invalidated"));
  }, [deckId, utils, store, history, setHistoryNotice]);

  const retrySlide = useCallback(
    (slideId: string) => {
      store.retrySlide(slideId);
    },
    [store],
  );

  const retryTitle = useCallback(() => {
    store.retryTitle();
  }, [store]);

  return {
    problemId,
    problem,
    titleConflict: snapshot.titleConflict,
    titleError: snapshot.titleError,
    reloadConflictedSlide,
    reloadConflictedTitle,
    retrySlide,
    retryTitle,
  };
}

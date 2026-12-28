"use client";

import {
  createContext,
  useContext,
  useEffect,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { parseSlideData, type SlideData } from "@slide-solution/shared";
import { trpc } from "@/lib/trpc";
import { CommandHistory, createStoreApplier } from "./editor-commands";
import {
  DeckDraftStore,
  TITLE_KEY,
  type DeckDraftSnapshot,
  type SlideDraftInput,
} from "./deck-draft-store";

// React binding for the draft controller. The provider owns one store per
// deck editor mount, wires the tRPC mutations into it and re-bases it from
// fresh server fetches (syncFromServer preserves dirty drafts). Consumers
// read the immutable snapshot through useSyncExternalStore. It also owns the
// local command history (undo/redo): pure TypeScript, fed by the store's
// business-change emissions, reset when the deck changes (keyed provider).

export interface DeckDraftServerData {
  title: string;
  version: number;
  slides: readonly SlideDraftInput[];
}

interface DeckDraftContextValue {
  store: DeckDraftStore;
  snapshot: DeckDraftSnapshot;
  history: CommandHistory;
  contentWritesEnabled: boolean;
  mediaWritesEnabled: boolean;
}

const DeckDraftContext = createContext<DeckDraftContextValue | null>(null);

// Placeholder mutations replaced by the provider's wiring effect after mount.
const unwiredMutations = {
  updateSlide: () => Promise.reject(new Error("draft store mutations not wired yet")),
  updateSpeakerNote: () => Promise.reject(new Error("draft store mutations not wired yet")),
  renameDeck: () => Promise.reject(new Error("draft store mutations not wired yet")),
};

export function DeckDraftProvider({
  deckId,
  deck,
  contentWritesEnabled = false,
  mediaWritesEnabled = false,
  children,
}: {
  deckId: string;
  deck: DeckDraftServerData;
  contentWritesEnabled?: boolean;
  mediaWritesEnabled?: boolean;
  children: ReactNode;
}) {
  const utils = trpc.useUtils();
  const updateSlide = trpc.decks.updateSlide.useMutation();
  const updateSpeakerNote = trpc.decks.updateSpeakerNote.useMutation();
  const rename = trpc.decks.rename.useMutation();
  const [store] = useState(
    () =>
      new DeckDraftStore({
        deckId,
        title: deck.title,
        titleVersion: deck.version,
        slides: deck.slides,
        // Replaced by the effects below immediately after mount, before any
        // user input can schedule a write.
        mutations: unwiredMutations,
      }),
  );
  // Local undo/redo history for this presentation (in-memory: a page reload
  // or a deck change resets the stacks). Fed by the store's business-change
  // emissions; replays go back through the store's input methods.
  const [history] = useState(() => new CommandHistory(createStoreApplier(store)));

  useEffect(() => store.onBusinessChange((change) => history.handle(change)), [store, history]);

  // Commands targeting an entity in conflict (or gone) are suspended until
  // the conflict is resolved — EXCEPT the restores: undoing a delete and
  // redoing an add are exactly the replays that must run while the slide is
  // absent (they re-create it server-side). Entity ids resolve through the
  // history's identity map (a restored slide gets a new server identity).
  useEffect(() => {
    history.setGuard((entry, direction) => {
      const snap = store.getSnapshot();
      if (entry.entityId === TITLE_KEY) return !snap.titleConflict;
      // Group entries list every member identity: the guard
      // evaluates ALL of them — a group delete needs every member present and
      // conflict-free, a group restore needs every member absent.
      const ids = entry.entityIds ?? [entry.entityId];
      const slides = ids.map((id) => snap.slides[history.resolveEntity(id)]);
      const allPresent = slides.every((slide) => !!slide && !slide.conflict);
      const allAbsent = slides.every((slide) => !slide);
      if (entry.labelKey === "editor.action_delete_slide") {
        // Undo re-creates the slide (allowed while absent); redo deletes it
        // again (needs it present and conflict-free).
        return direction === "undo" ? allAbsent : allPresent;
      }
      if (entry.labelKey === "editor.action_add_slide") {
        // Undo deletes the created slides (needs them present); redo
        // re-creates them together (allowed while absent).
        return direction === "undo" ? allPresent : allAbsent;
      }
      return allPresent;
    });
  }, [store, history]);

  useEffect(() => {
    store.setRefetch(async () => {
      const fresh = await utils.decks.get.fetch({ id: deckId });
      return {
        title: fresh.title,
        titleVersion: fresh.version,
        slides: toSlideDraftInputs(fresh.slides),
      };
    });
  }, [store, utils, deckId]);

  useEffect(() => {
    store.setMutations({
      updateSlide: async (input) => {
        const row = await updateSlide.mutateAsync(input);
        return {
          version: row.version,
          data: parseSlideData(row.data),
          timerSeconds: row.timerSeconds,
          imageId: row.imageId,
        };
      },
      updateSpeakerNote: async (input) => {
        const row = await updateSpeakerNote.mutateAsync(input);
        return { version: row.version, speakerNotes: row.speakerNotes };
      },
      renameDeck: async (input) => {
        const row = await rename.mutateAsync(input);
        return { version: row.version, title: row.title };
      },
    });
  }, [store, updateSlide, updateSpeakerNote, rename]);

  // Reversible cleanup vs definitive destruction: the cleanup schedules the
  // disposal on the next tick; the StrictMode remount re-attaches
  // synchronously and cancels it. Only a real unmount destroys the store,
  // releasing subscriptions and delays. A late response of a previous deck
  // can never touch the new deck: the provider is keyed by deck id and the
  // store ignores everything after its definitive disposal.
  useEffect(() => {
    store.attach();
    return () => store.detach();
  }, [store]);

  // Re-base from fresh server data (after structural mutations invalidate the
  // deck query). Dirty drafts are preserved by the store.
  useEffect(() => {
    store.syncFromServer({
      title: deck.title,
      titleVersion: deck.version,
      slides: deck.slides,
    });
  }, [store, deck]);

  const snapshot = useSyncExternalStore(store.subscribe, store.getSnapshot);
  const [contextValue] = useState(() => ({ store, history }));
  return (
    <DeckDraftContext.Provider value={{ ...contextValue, snapshot, contentWritesEnabled, mediaWritesEnabled }}>
      {children}
    </DeckDraftContext.Provider>
  );
}

export function useDeckDraft(): DeckDraftContextValue {
  const ctx = useContext(DeckDraftContext);
  if (!ctx) throw new Error("useDeckDraft must be used within DeckDraftProvider");
  return ctx;
}

/** Builds the store's slide inputs from a decks.get response. */
export function toSlideDraftInputs(
  slides: readonly {
    id: string;
    data: unknown;
    timerSeconds: number | null;
    speakerNotes: string | null;
    version: number;
    imageId?: string | null;
  }[],
): SlideDraftInput[] {
  return slides.map((s) => ({
    id: s.id,
    data: s.data as SlideData,
    timerSeconds: s.timerSeconds,
    speakerNotes: s.speakerNotes,
    version: s.version,
    imageId: s.imageId ?? null,
  }));
}

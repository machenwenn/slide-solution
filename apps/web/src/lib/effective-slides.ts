import type { SlideData } from "@slide-solution/shared";
import type { EditorSlide } from "@/components/slides/types";
import type { ContentDraftReview } from "./content-draft";

// Effective-slide merge: the editor renders the
// server rows merged with the local drafts so the preview and the forms
// reflect typing immediately. This pure class owns that merge and its cache,
// keeping React out of it (no ref access during render).

export interface EffectiveSlideDraft {
  data: SlideData;
  timerSeconds: number | null;
  speakerNotes: string | null;
  version: number;
  imageId: string | null;
  contentReview?: ContentDraftReview;
  sourceMediaWritesRequired?: boolean;
}

export interface EffectiveSlideServer {
  id: string;
  position: number;
  type: string;
}

interface CacheEntry {
  server: EffectiveSlideServer | undefined;
  data: SlideData;
  timerSeconds: number | null;
  speakerNotes: string | null;
  version: number;
  imageId: string | null;
  contentReview?: ContentDraftReview;
  sourceMediaWritesRequired?: boolean;
  index: number;
  merged: EditorSlide;
}

/**
 * Merges server rows with local drafts into the effective slide list.
 * Drafts are keyed by slide ID: reorders never transfer a modification to
 * the element that takes the same position. The merge preserves the object
 * identity of unmodified slides — the cache key is the set of inputs the
 * merged row actually reads (the draft store re-creates draft objects on
 * every publish, so draft identity alone would never hit): a keystroke in
 * one slide re-creates only that row, keeping renders and garbage
 * collection proportional to the change, not to the deck size. A slide
 * that disappeared server-side is synthesized from its draft so the content
 * stays visible and recoverable until the user explicitly abandons it.
 */
export class EffectiveSlideMerge {
  private cache = new Map<string, CacheEntry>();

  compute(
    order: readonly string[],
    drafts: Readonly<Record<string, EffectiveSlideDraft | undefined>>,
    serverById: ReadonlyMap<string, EffectiveSlideServer>,
  ): EditorSlide[] {
    const previous = this.cache;
    const next = new Map<string, CacheEntry>();
    const merged: EditorSlide[] = [];
    order.forEach((sid, index) => {
      const draft = drafts[sid];
      if (!draft) return;
      const server = serverById.get(sid);
      const cached = previous.get(sid);
      if (
        cached &&
        cached.server === server &&
        cached.data === draft.data &&
        cached.timerSeconds === draft.timerSeconds &&
        cached.speakerNotes === draft.speakerNotes &&
        cached.version === draft.version &&
        cached.imageId === draft.imageId &&
        cached.contentReview === draft.contentReview &&
        cached.sourceMediaWritesRequired === draft.sourceMediaWritesRequired &&
        cached.index === index
      ) {
        next.set(sid, cached);
        merged.push(cached.merged);
        return;
      }
      const slide: EditorSlide = server
        ? {
            id: server.id,
            position: server.position,
            type: server.type,
            data: draft.data,
            timerSeconds: draft.timerSeconds,
            speakerNotes: draft.speakerNotes,
            version: draft.version,
            imageId: draft.imageId,
            contentReview: draft.contentReview,
            sourceMediaWritesRequired: draft.sourceMediaWritesRequired,
          }
        : {
            id: sid,
            position: index,
            type: draft.data.type,
            data: draft.data,
            timerSeconds: draft.timerSeconds,
            speakerNotes: draft.speakerNotes,
            version: draft.version,
            imageId: draft.imageId,
            contentReview: draft.contentReview,
            sourceMediaWritesRequired: draft.sourceMediaWritesRequired,
          };
      const entry: CacheEntry = {
        server,
        data: draft.data,
        timerSeconds: draft.timerSeconds,
        speakerNotes: draft.speakerNotes,
        version: draft.version,
        imageId: draft.imageId,
        contentReview: draft.contentReview,
        sourceMediaWritesRequired: draft.sourceMediaWritesRequired,
        index,
        merged: slide,
      };
      next.set(sid, entry);
      merged.push(slide);
    });
    this.cache = next;
    return merged;
  }
}

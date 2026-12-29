import { normalizeSpeakerNote } from "@slide-solution/shared";
import {
  TITLE_KEY,
  dataJson,
  type DeckDraftServerState,
  type DeckDraftSnapshot,
} from "./deck-draft-helpers";

export type Channel = "data" | "note" | "title";

/** Canonical key of a write channel: slide data, slide note or title. */
export function channelKey(key: string, channel: Channel): string {
  return channel === "title" ? TITLE_KEY : `${key}:${channel}`;
}

/** The WANTED value of a channel: the current draft, canonically compared.
 *  Raw invalid input (an emptied duration text) stays out of this
 *  comparison — it keeps the entity invalid and blocks the launch. */
export function channelValue(
  snapshot: DeckDraftSnapshot,
  key: string,
  channel: Channel,
): string {
  if (channel === "title") return snapshot.title;
  const d = snapshot.slides[key];
  if (!d) return "";
  return channel === "data"
    ? dataJson(d.data, d.timerSeconds, undefined, d.imageId)
    : (normalizeSpeakerNote(d.speakerNotes) ?? "");
}

/** The last confirmed value and version of a channel (synchronization
 *  layer; never part of the document). */
export function channelConfirmed(
  confirmedData: ReadonlyMap<string, string>,
  confirmedNote: ReadonlyMap<string, string | null>,
  confirmedTitle: string,
  snapshot: DeckDraftSnapshot,
  key: string,
  channel: Channel,
): { value: string; version: number } {
  if (channel === "title") {
    return { value: confirmedTitle, version: snapshot.titleVersion };
  }
  const d = snapshot.slides[key];
  const version = d?.version ?? 0;
  return channel === "data"
    ? { value: confirmedData.get(key) ?? "", version }
    : { value: confirmedNote.get(key) ?? "", version };
}

/** The server value and version of a channel from a fresh read, or null
 *  when the slide is gone server-side. */
export function channelServerValue(
  fresh: DeckDraftServerState,
  key: string,
  channel: Channel,
): { value: string; version: number } | null {
  if (channel === "title") return { value: fresh.title, version: fresh.titleVersion };
  const row = fresh.slides.find((s) => s.id === key);
  if (!row) return null;
  return channel === "data"
    ? { value: dataJson(row.data, row.timerSeconds, undefined, row.imageId ?? null), version: row.version }
    : { value: normalizeSpeakerNote(row.speakerNotes) ?? "", version: row.version };
}

import {
  maskSlideData,
  normalizeSpeakerNote,
  parsePresentationDocumentV1,
  parseSlideData,
  slideDocumentV1Schema,
  slideTypeConcordanceError,
  type PresentationDocumentV1,
  type PublicSlide,
  type SessionPhase,
  type SlideData,
  type SlideDocumentV1,
} from "@slide-solution/shared";

// Adapters between the canonical V1 document contract and the outside world
// (spec "Contrat du document V1", commit 2). Pure TypeScript: no React, no
// Prisma client, no browser — the store, the editor, the realtime broadcast
// and the server routers all call these functions.
//
// Format recognition: the current relational rows carry NO format version
// column. Their adapter identifies the format by validation — a row whose
// data parses as a known SlideData, whose type column concords with
// data.type and which satisfies the V1 slide schema is a recognized
// historical row, convertible to V1. The format version belongs to the
// serialized envelope (parseDocumentEnvelope); an envelope with an unknown
// or future schemaVersion is REFUSED, never guessed.

/** A deck row as read from the relational tables (no format version). */
export interface HistoricalDeckRow {
  readonly id: string;
  readonly title: string;
}

/** A slide row as read from the relational tables. `speakerNotes` may be
 *  absent (public/session reads never select it). */
export interface HistoricalSlideRow {
  readonly id: string;
  readonly position: number;
  readonly type: string;
  readonly data: unknown;
  readonly timerSeconds: number | null;
  readonly speakerNotes?: string | null;
  readonly imageId?: string | null;
}

/** Thrown when a historical row cannot be recognized as a convertible
 *  format: unparseable data or a type column that disagrees with
 *  data.type. A recognized historical format is never confused with an
 *  unknown one. */
export class UnrecognizedHistoricalFormatError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UnrecognizedHistoricalFormatError";
  }
}

/** Thrown when a serialized envelope carries an unknown or future
 *  schemaVersion. `messageKey` is the i18n key of the localized refusal
 *  shown to the user; no write is ever constructed from such a document. */
export class UnknownDocumentFormatError extends Error {
  readonly messageKey = "editor.unknown_document_format";

  constructor(readonly schemaVersion: unknown) {
    super(`Unknown document format version: ${String(schemaVersion)}`);
    this.name = "UnknownDocumentFormatError";
  }
}

/** Validates one historical slide row and converts it to a V1 slide
 *  document. The logical id initializes from the persisted row id — after a
 *  full reload the history restarts empty and persisted ids initialize the
 *  logical identities (documented limit). */
export function parseHistoricalSlideRow(row: HistoricalSlideRow): SlideDocumentV1 {
  let data: SlideData;
  try {
    data = parseSlideData(row.data);
  } catch {
    throw new UnrecognizedHistoricalFormatError(
      `Slide ${row.id}: data is not a recognized slide format`,
    );
  }
  const concordance = slideTypeConcordanceError(row.type, data);
  if (concordance) {
    throw new UnrecognizedHistoricalFormatError(`Slide ${row.id}: ${concordance}`);
  }
  const parsed = slideDocumentV1Schema.safeParse({
    id: row.id,
    data,
    timerSeconds: row.timerSeconds,
    speakerNotes: normalizeSpeakerNote(row.speakerNotes),
    imageId: row.imageId ?? null,
  });
  if (!parsed.success) {
    throw new UnrecognizedHistoricalFormatError(
      `Slide ${row.id}: row does not satisfy the V1 contract: ${parsed.error.message}`,
    );
  }
  return parsed.data;
}

/** Reads historical rows into a canonical V1 document. Rows are ordered by
 *  their position column; the document order deduces positions. The whole
 *  document is validated, so any invariant violation refuses the read.
 *  Opening a deck never migrates anything in the database. */
export function readHistoricalDocument(
  deck: HistoricalDeckRow,
  rows: readonly HistoricalSlideRow[],
): PresentationDocumentV1 {
  const slides = [...rows]
    .sort((a, b) => a.position - b.position)
    .map((row) => parseHistoricalSlideRow(row));
  return parsePresentationDocumentV1({
    schemaVersion: 1,
    id: deck.id,
    title: deck.title,
    slideOrder: slides.map((s) => s.id),
    slides: Object.fromEntries(slides.map((s) => [s.id, s])),
  });
}

/** Parses a serialized document envelope. Only schemaVersion 1 is
 *  readable; anything else — including a missing version — is refused with
 *  a localized error instead of being guessed or silently downgraded. */
export function parseDocumentEnvelope(input: unknown): PresentationDocumentV1 {
  const version =
    input !== null && typeof input === "object"
      ? (input as { schemaVersion?: unknown }).schemaVersion
      : undefined;
  if (version !== 1) throw new UnknownDocumentFormatError(version);
  return parsePresentationDocumentV1(input);
}

/** Refuses to construct any write from a document whose format this version
 *  cannot read. Call before building mutations from an enveloped document. */
export function assertWritableDocument(document: PresentationDocumentV1): void {
  if (document.schemaVersion !== 1) throw new UnknownDocumentFormatError(document.schemaVersion);
}

/** Mutation construction: the restoreSlide input for one slide of the
 *  document, with its position deduced from the order (or explicitly
 *  overridden when the restoration re-inserts a slide captured before its
 *  deletion) and its stable media reference preserved. Technical versions
 *  come from the synchronization layer, never from the document. */
export function buildRestoreSlideInput(
  document: PresentationDocumentV1,
  slideId: string,
  structureVersion: number,
  positionOverride?: number,
  operationKey?: string,
): {
  deckId: string;
  structureVersion: number;
  operationKey: string;
  position: number;
  type: SlideData["type"];
  data: SlideData;
  timerSeconds: number | null;
  speakerNotes: string | null;
  imageId: string | null;
} {
  assertWritableDocument(document);
  const slide = document.slides[slideId];
  if (!slide) throw new Error(`Slide ${slideId} is not in the document`);
  const deduced = document.slideOrder.indexOf(slideId);
  if (deduced < 0) throw new Error(`Slide ${slideId} is not in the document order`);
  const position = positionOverride ?? deduced;
  return {
    deckId: document.id,
    structureVersion,
    operationKey: operationKey ?? crypto.randomUUID(),
    position,
    type: slide.data.type,
    data: slide.data,
    timerSeconds: slide.data.type === "content" ? null : slide.timerSeconds,
    speakerNotes: slide.speakerNotes,
    imageId: slide.imageId,
  };
}

/** Mutation construction: the restoreSlides (group) input for several slides
 *  of the document (spec commit 6). Each member keeps its expected position;
 *  the group link comes from the creation history, never from proximity or
 *  type. Invalid captured content refuses here instead of reaching the
 *  server. */
export function buildRestoreSlidesInput(
  document: PresentationDocumentV1,
  slideIds: readonly string[],
  structureVersion: number,
  positions: Readonly<Record<string, number>>,
  operationKey?: string,
): {
  deckId: string;
  structureVersion: number;
  operationKey: string;
  slides: Array<{
    position: number;
    type: SlideData["type"];
    data: SlideData;
    timerSeconds: number | null;
    speakerNotes: string | null;
    imageId: string | null;
  }>;
} {
  assertWritableDocument(document);
  const slides = slideIds.map((slideId) => {
    const slide = document.slides[slideId];
    if (!slide) throw new Error(`Slide ${slideId} is not in the document`);
    if (!document.slideOrder.includes(slideId)) {
      throw new Error(`Slide ${slideId} is not in the document order`);
    }
    return {
      position: positions[slideId] ?? document.slideOrder.indexOf(slideId),
      type: slide.data.type,
      data: slide.data,
      timerSeconds: slide.data.type === "content" ? null : slide.timerSeconds,
      speakerNotes: slide.speakerNotes,
      imageId: slide.imageId,
    };
  });
  return {
    deckId: document.id,
    structureVersion,
    operationKey: operationKey ?? crypto.randomUUID(),
    slides,
  };
}

/** Mutation construction: the updateSlide input for one slide of the
 *  document. The expected version comes from the synchronization layer. */
export function buildUpdateSlideInput(
  document: PresentationDocumentV1,
  slideId: string,
  version: number,
): {
  deckId: string;
  slideId: string;
  data: SlideData;
  timerSeconds: number | null;
  imageId: string | null;
  version: number;
} {
  assertWritableDocument(document);
  const slide = document.slides[slideId];
  if (!slide) throw new Error(`Slide ${slideId} is not in the document`);
  return {
    deckId: document.id,
    slideId,
    data: slide.data,
    timerSeconds: slide.data.type === "content" ? null : slide.timerSeconds,
    imageId: slide.imageId,
    version,
  };
}

/**
 * Explicit role/phase filter before any broadcast or public read: the
 * projection of a V1 slide for a given role. Private speaker notes and the
 * stable media reference NEVER leave this function, for any role. The data
 * is masked according to the phase for public roles (no solution before
 * reveal, including presentation properties); the host role keeps the full
 * data (the editor preview and the host console are owner views). Frozen
 * SessionSlide rows are never modified here.
 */
export function projectPublicSlide(
  slide: SlideDocumentV1,
  position: number,
  phase: SessionPhase,
  imageUrl: string | null,
  role: "host" | "public",
): PublicSlide {
  return {
    id: slide.id,
    position,
    type: slide.data.type,
    title: "title" in slide.data ? (slide.data.title ?? "") : "",
    timerSeconds: slide.data.type === "content" ? null : slide.timerSeconds,
    imageUrl,
    data: role === "host" ? slide.data : maskSlideData(slide.data, phase),
  };
}

/** Raw draft values of one slide, as held by the draft store. Raw invalid
 *  input (an emptied duration, an unchecked answer set) never reaches the
 *  validated document: it stays in the draft, correctable, and blocks the
 *  launch. */
export interface DraftSlideValues {
  readonly id: string;
  readonly data: SlideData;
  readonly timerSeconds: number | null;
  readonly speakerNotes: string | null;
  readonly imageId: string | null;
}

/** Projects draft values into a canonical document. Throws (ZodError or
 *  Error) when any value is invalid: raw invalid input stays in the draft,
 *  outside the validated document. Callers that must keep an invalid draft
 *  visible and correctable catch and fall back to the draft values. */
export function projectDraftDocument(input: {
  deckId: string;
  title: string;
  order: readonly string[];
  slides: Readonly<Record<string, DraftSlideValues | undefined>>;
}): PresentationDocumentV1 {
  const slides = input.order.map((id) => {
    const draft = input.slides[id];
    if (!draft) throw new Error(`Slide ${id} has no draft`);
    const parsed = slideDocumentV1Schema.safeParse({
      id: draft.id,
      data: draft.data,
      timerSeconds: draft.timerSeconds,
      speakerNotes: normalizeSpeakerNote(draft.speakerNotes),
      imageId: draft.imageId,
    });
    if (!parsed.success) {
      throw new Error(`Slide ${id} draft is invalid: ${parsed.error.message}`);
    }
    return parsed.data;
  });
  return parsePresentationDocumentV1({
    schemaVersion: 1,
    id: input.deckId,
    title: input.title,
    slideOrder: [...input.order],
    slides: Object.fromEntries(slides.map((s) => [s.id, s])),
  });
}

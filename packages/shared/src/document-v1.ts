import { z } from "zod";

import { assetIdSchema, type AssetId } from "./asset-id";
import { deckTitleSchema } from "./deck";
import {
  opaqueIdSchema,
  PRESENTATION_SLIDES_MAX,
  presentationSlideIdsSchema,
} from "./input-limits";
import {
  contentMediaConcordanceError,
  slideDataSchema,
  type SlideData,
} from "./slides";
import { speakerNoteSchema } from "./speaker-notes";
import { hasSlideTimer, slideTimerSchema } from "./timer";

// Canonical business document contract V1 (spec "Contrat du document V1",
// commit 1). Pure TypeScript: no React, no Prisma, no browser, no graphics
// library — the editor, the server adapters and future graphic tools all
// speak this one format. Geometry, rich text and creation tools belong to a
// later schema; this version fixes identity, order, the representation of
// current data, migrations and revision rules.
//
// Deliberately OUTSIDE the contract (they live in the synchronization
// layer, never inside a command or a document): the title/structure/per-slide
// technical versions, raw invalid duration text, selection, zoom, panels and
// in-flight requests. Intermediate inputs stay in the draft; an invalid value
// remains correctable and blocks the launch. Technical versions are never
// restored from a command.

/** Logical identity of a slide. Stable for the whole life of the open
 *  document, including deletion and restoration: a restored slide keeps its
 *  logical id while the adapter maps it to a new server id. After a full
 *  reload the history restarts empty and persisted ids may initialize the
 *  logical identities (documented limit). A duplication gets its own ids. */
export type SlideId = string;

export { assetIdSchema, type AssetId } from "./asset-id";

/** One slide of the document. The position is deduced from the order, never
 *  stored here. `data.type` is the single source of the slide type. */
export interface SlideDocumentV1 {
  readonly id: SlideId;
  readonly data: SlideData;
  readonly timerSeconds: number | null;
  readonly speakerNotes: string | null;
  readonly imageId: AssetId | null;
}

/** The whole presentation. `slideOrder` contains every slide id exactly
 *  once; `slides` is keyed by the same logical ids. */
export interface PresentationDocumentV1 {
  readonly schemaVersion: 1;
  readonly id: string;
  readonly title: string;
  readonly slideOrder: readonly SlideId[];
  readonly slides: Readonly<Record<SlideId, SlideDocumentV1>>;
}

/** The document plus its local revision. The revision starts at zero and
 *  increases once per effective local transaction — including Undo and
 *  Redo. An effective keystroke may advance it even when it merges with the
 *  previous entry in the history; a network confirmation, a failure without
 *  change, a focus or a selection never advance it. An external replacement
 *  invalidates incompatible commands and opens a new synchronization base. */
export interface DocumentState {
  readonly document: PresentationDocumentV1;
  readonly revision: number;
}

const slideIdSchema = opaqueIdSchema;

/** One slide of the document. The timer follows the existing rules: timed
 *  types accept null (legacy decks saved without a duration) or an integer
 *  within 5–300 seconds; spinner and leaderboard must be null. Legacy content
 *  durations remain readable and are normalized to null on the next write.
 *  Raw invalid input never reaches the validated document — it stays in the
 *  draft. */
export const slideDocumentV1Schema = z
  .object({
    id: slideIdSchema,
    data: slideDataSchema,
    timerSeconds: z.union([slideTimerSchema, z.null()]),
    speakerNotes: z.union([speakerNoteSchema, z.null()]),
    imageId: z.union([assetIdSchema, z.null()]),
  })
  .superRefine((slide, ctx) => {
    if (slide.data.type === "content") {
      const mediaError = contentMediaConcordanceError(slide.data, slide.imageId);
      if (mediaError) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["imageId"],
          message: mediaError,
        });
      }
    }
    if (slide.data.type !== "content" && !hasSlideTimer(slide.data.type) && slide.timerSeconds !== null) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["timerSeconds"],
        message: "This slide type has no timer",
      });
    }
  });

/**
 * The canonical document. Cross-field invariants are enforced here, once:
 * the order contains every id exactly once, every ordered id exists in
 * `slides`, no unexpected key exists, and each slide's own `id` matches its
 * record key (identity concordance). The slide type concordance with a
 * historical row is checked by `slideTypeConcordanceError` (the row type
 * column is adapter input, not document data).
 */
export const presentationDocumentV1Schema = z
  .object({
    schemaVersion: z.literal(1),
    id: opaqueIdSchema,
    title: deckTitleSchema,
    slideOrder: presentationSlideIdsSchema,
    slides: z.record(slideIdSchema, slideDocumentV1Schema),
  })
  .superRefine((doc, ctx) => {
    if (Object.keys(doc.slides).length > PRESENTATION_SLIDES_MAX) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["slides"],
        message: `Presentation exceeds ${PRESENTATION_SLIDES_MAX} slides`,
      });
    }
    const seen = new Set<string>();
    for (const [index, id] of doc.slideOrder.entries()) {
      if (seen.has(id)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["slideOrder", index],
          message: "Duplicate slide id in slideOrder",
        });
      }
      seen.add(id);
      if (!doc.slides[id]) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["slideOrder", index],
          message: "slideOrder references a missing slide",
        });
      }
    }
    for (const [key, slide] of Object.entries(doc.slides)) {
      if (!seen.has(key)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["slides", key],
          message: "Slide key is missing from slideOrder",
        });
      }
      if (slide.id !== key) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["slides", key, "id"],
          message: "Slide id does not match its record key",
        });
      }
    }
  });

/** Validates an unknown input as a canonical V1 document. Throws a ZodError
 *  listing every invariant violation. The return annotation doubles as a
 *  compile-time check that the schema output matches the normative
 *  interface. */
export function parsePresentationDocumentV1(input: unknown): PresentationDocumentV1 {
  return presentationDocumentV1Schema.parse(input);
}

/** Type concordance between a historical row (its `type` column) and its
 *  serialized data: the two must agree. Returns an error message when they
 *  diverge, null when they concord. Adapters call this when reading rows;
 *  a recognized historical format is never confused with an unknown one. */
export function slideTypeConcordanceError(rowType: string, data: SlideData): string | null {
  return rowType === data.type ? null : `Slide type "${rowType}" does not match data.type "${data.type}"`;
}

/** Position of a slide, deduced from the order (never stored). Returns -1
 *  when the id is not in the order. */
export function slidePosition(doc: PresentationDocumentV1, id: SlideId): number {
  return doc.slideOrder.indexOf(id);
}

/** Canonical serialization of slide data for comparison: object keys are
 *  sorted so key-permuted equivalents compare equal, while array order
 *  (answers, statements, pairs) is preserved — reordering an answer array
 *  is a real change. */
export function canonicalSlideDataJson(data: SlideData): string {
  const sortValue = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(sortValue);
    if (value !== null && typeof value === "object") {
      const out: Record<string, unknown> = {};
      for (const key of Object.keys(value).sort()) {
        out[key] = sortValue((value as Record<string, unknown>)[key]);
      }
      return out;
    }
    return value;
  };
  return JSON.stringify(sortValue(data));
}

/** Structural equality of two slide data payloads: independent of object
 *  key order, sensitive to array order. */
export function sameSlideData(a: SlideData, b: SlideData): boolean {
  return canonicalSlideDataJson(a) === canonicalSlideDataJson(b);
}

/** Local revision counter. Starts at zero; `advance` is called exactly once
 *  per effective local transaction by the editor core (content edit, note,
 *  title, structural action, Undo, Redo) — never by network
 *  confirmations, no-change failures, focus or selection. */
export class LocalRevision {
  private current = 0;

  get value(): number {
    return this.current;
  }

  advance(): number {
    this.current += 1;
    return this.current;
  }
}

/** Builds the initial state of a document: revision zero. */
export function initialDocumentState(document: PresentationDocumentV1): DocumentState {
  return { document, revision: 0 };
}

/** Returns the state after one effective local transaction: same document,
 *  revision incremented once. */
export function advanceDocumentState(state: DocumentState, document: PresentationDocumentV1): DocumentState {
  return { document, revision: state.revision + 1 };
}

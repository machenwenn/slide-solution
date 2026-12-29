import type { z } from "zod";
import type { SessionPhase } from "../session/session";
import type { GraphicTextElement } from "../content-graphic/schema";
import type { ContentCompositionLayout } from "./content-compositions";

// Declarative slide-type contract. A slide type is fully described here:
// schemas, pure aggregate, editor defaults and the behavioral flags the
// generic game engine relies on. Adding a slide type = one module in this
// folder + one entry in the registry (slides/index.ts); the engine, the
// socket contract and the screens never change. See docs/architecture.md §5.

/** How player answers are accepted while the slide is shown. */
export type AnswerPolicy =
  /** no player input at all (content, spinner) */
  | "none"
  /** one answer per participant, no replacement (pickanswer) */
  | "once"
  /** the answer may be replaced until the slide locks (poll, word cloud, open text) */
  | "replace";

/**
 * Deck-editor grouping. "quiz" = scored question slides (they auto-insert a
 * leaderboard slide after them and share the question-only editor layout);
 * "content" = static slides; "interactive" = live participation without an
 * answer key (icebreakers).
 */
export type SlideCategory = "quiz" | "content" | "interactive";

export interface SlideDefaultDataOptions {
  readonly createId?: (role: GraphicTextElement["role"] | "image") => string;
  readonly contentLayout?: ContentCompositionLayout;
}

export interface SlideTypeDefinition<D = unknown, P = unknown, A = unknown> {
  type: string;
  category: SlideCategory;
  /** Zod schema for the authoring data (stored in Slide.data). Input is unknown: schemas may use defaults. */
  dataSchema: z.ZodType<D>;
  /** Zod schema for the player payload, or null when the type accepts no input. */
  playerPayloadSchema: z.ZodType<P> | null;
  /** Pure server-side reducer over all submitted payloads. */
  aggregate(payloads: P[], data: D): A;
  /** Default authoring data when the host adds a slide of this type. */
  defaultData(options?: SlideDefaultDataOptions): D;
  answerPolicy: AnswerPolicy;
  /** Rebroadcast results on every answer while showing (live aggregates). */
  liveResults: boolean;
  /** Emit results (and score) when leaving the slide without an explicit reveal. */
  revealOnAdvance: boolean;
  /**
   * The slide has an answer to reveal: the host may trigger the "reveal"
   * phase on it (currently quiz; future question-like types set this too).
   * Drives the reveal intent in the session machine and the reveal jingle.
   */
  revealsAnswer: boolean;
  /** What clients may see, per phase (e.g. hide the quiz correct answer pre-reveal). */
  mask?(data: D, phase: SessionPhase): unknown;
}

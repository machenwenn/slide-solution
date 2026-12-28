import {
  slideDocumentV1Schema,
  type LeaderboardPayload,
  type PublicSlide,
  type ResultsPayload,
  type SessionState,
} from "@slide-solution/shared";

import { projectPublicSlide } from "@/lib/document-v1-adapter";
import type { EditorSlide, SlideViewProps } from "./types";

// Graphical slide preview for the deck editor: renders the real projector
// component with fabricated props. All dummy data is local-only — nothing is
// persisted or sent over the network (no socket is involved).

/** Dummy reveal aggregates so poll/word-cloud/open-text previews are legible. */
function dummyResults(slide: EditorSlide): ResultsPayload | null {
  const d = slide.data;
  switch (slide.type) {
    case "poll": {
      const counts = ("options" in d ? d.options : []).map((_, i) => [4, 7, 2, 5][i % 4] ?? 1);
      return {
        slideId: slide.id,
        aggregate: { type: "poll", counts, total: counts.reduce((a, b) => a + b, 0) },
      };
    }
    case "wordcloud":
      return {
        slideId: slide.id,
        aggregate: {
          type: "wordcloud",
          entries: [
            { word: "moment", count: 9 },
            { word: "équipe", count: 7 },
            { word: "idée", count: 5 },
            { word: "rapide", count: 3 },
          ],
        },
      };
    case "opentext":
      return {
        slideId: slide.id,
        aggregate: { type: "opentext", total: 3 },
        extras: {
          // Complete OpenTextAnswerView shapes with unique ids: AnswerWall
          // keys rows by answer id, so missing ids produced duplicate-key
          // warnings and empty rows in the editor preview.
          answers: [
            { id: "demo-answer-1", displayName: "", text: "", receivedAt: 0, highlighted: false },
            { id: "demo-answer-2", displayName: "", text: "", receivedAt: 0, highlighted: false },
            { id: "demo-answer-3", displayName: "", text: "", receivedAt: 0, highlighted: true },
          ],
        },
      };
    default:
      return null;
  }
}

/** Dummy leaderboard: three example players without display names. */
function dummyLeaderboard(): LeaderboardPayload {
  return {
    entries: [
      { rank: 1, participantId: "p1", displayName: "", score: 1200 },
      { rank: 2, participantId: "p2", displayName: "", score: 900 },
      { rank: 3, participantId: "p3", displayName: "", score: 500 },
    ],
  };
}

export function slidePreviewProps(slide: EditorSlide, position: number): SlideViewProps {
  // Question/content slides preview in "show" with their real data; result-style
  // slides preview in "reveal" with the dummy aggregates above.
  const reveal = ["poll", "wordcloud", "opentext", "leaderboard"].includes(slide.type);
  const phase = reveal ? "reveal" : "show";
  // The preview traverses the V1 contract: the editor slide is validated as
  // a slide document and projected through the explicit public filter. An
  // invalid draft (still being corrected) keeps its raw data visible — it
  // stays in the draft, outside the validated document.
  let pub: PublicSlide;
  const docSlide = slideDocumentV1Schema.safeParse({
    id: slide.id,
    data: slide.data,
    timerSeconds: slide.timerSeconds,
    speakerNotes: slide.speakerNotes,
    imageId: slide.imageId,
  });
  if (docSlide.success) {
    // Host role: the editor preview is an owner view and keeps the full
    // data (correct answers included), exactly as before the contract.
    pub = projectPublicSlide(docSlide.data, position, phase, null, "host");
  } else {
    pub = {
      id: slide.id,
      position,
      type: slide.type,
      title: "title" in slide.data ? slide.data.title : "",
      timerSeconds: slide.timerSeconds,
      imageUrl: null,
      data: slide.data,
    };
  }
  const state = {
    phase,
    participants: [],
    pin: "000000",
    deckId: "",
    currentSlideIndex: position - 1,
    slide: pub,
    slideState: {},
  } as unknown as SessionState;
  return {
    slide: pub,
    state,
    phase,
    results: dummyResults(slide),
    leaderboard: slide.type === "leaderboard" ? dummyLeaderboard() : null,
    slideEvent: null,
  };
}

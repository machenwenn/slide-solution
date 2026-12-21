import type {
  LeaderboardPayload,
  PublicSlide,
  ResultsPayload,
  SessionState,
} from "@slide-solution/shared";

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
          answers: [
            { displayName: "", score: 0 },
            { displayName: "", score: 0 },
            { displayName: "", score: 0 },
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
  const pub: PublicSlide = {
    id: slide.id,
    position,
    type: slide.type,
    title: "title" in slide.data ? slide.data.title : "",
    timerSeconds: slide.timerSeconds,
    imageUrl: null,
    data: slide.data,
  };
  // Question/content slides preview in "show" with their real data; result-style
  // slides preview in "reveal" with the dummy aggregates above.
  const reveal = ["poll", "wordcloud", "opentext", "leaderboard"].includes(slide.type);
  const phase = reveal ? "reveal" : "show";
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

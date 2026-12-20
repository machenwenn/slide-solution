import { z } from "zod";

import type { SlideTypeDefinition } from "./types";

const titleField = z.string().trim().max(200).default("");

// Leaderboard slide: spectators only, no player input, no own aggregate. Its
// whole purpose is to display the ranking — the engine emits the LEADERBOARD
// event as soon as this slide becomes current. A leaderboard slide is
// auto-inserted right after every quiz slide in the deck panel, and can be
// freely created or deleted like any other slide. By design it has no timer
// and no editable title (the editor exposes neither).

export const leaderboardSlideDataObject = z.object({
  type: z.literal("leaderboard"),
  title: titleField,
});

export type LeaderboardSlideData = z.infer<typeof leaderboardSlideDataObject>;

export type LeaderboardPlayerPayload = null;

export interface LeaderboardAggregate {
  type: "leaderboard",

}

export function aggregateLeaderboard(): LeaderboardAggregate {
  return { type: "leaderboard" };
}

export const leaderboardDefinition: SlideTypeDefinition<
  LeaderboardSlideData,
  LeaderboardPlayerPayload,
  LeaderboardAggregate
> = {
  type: "leaderboard",
  category: "interactive",
  dataSchema: leaderboardSlideDataObject,
  playerPayloadSchema: null,
  aggregate: () => aggregateLeaderboard(),
  defaultData: () => ({ type: "leaderboard", title: "" }),
  answerPolicy: "none",
  liveResults: false,
  revealOnAdvance: false,
  revealsAnswer: false,
};

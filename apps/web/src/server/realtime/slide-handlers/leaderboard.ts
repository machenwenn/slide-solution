// Leaderboard slide: no answers of its own. The engine emits the LEADERBOARD
// event when this slide becomes current; this handler only provides the
// slide's own (empty) results payload if ever requested.

import { aggregateLeaderboard } from "@slide-solution/shared";

import type { SlideHandler } from "./types";

export const leaderboardHandler: SlideHandler = {
  async buildResults({ slide }) {
    return { slideId: slide.id, aggregate: aggregateLeaderboard() };
  },
};

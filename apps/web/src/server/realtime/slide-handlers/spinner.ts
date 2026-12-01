import { randomInt } from "node:crypto";
import {
  aggregateSpinner,
  pickSpinnerWinner,
  SPINNER_EXCLUDED_KEY,
  spinRemoveActionSchema,
  type SpinResultPayload,
} from "@slide-solution/shared";
import type { RoomRuntime } from "../store";
import type { SlideHandler } from "./types";

// Spinner wheel: the server draws the winner uniformly at random among the
// participants not yet excluded on this slide; clients only animate. The
// draw is broadcast as a slide:event named "spin_result".

function excludedIds(room: RoomRuntime): string[] {
  const v = room.slideState[SPINNER_EXCLUDED_KEY];
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
}

export const spinnerHandler: SlideHandler = {
  async buildResults({ slide }) {
    return { slideId: slide.id, aggregate: aggregateSpinner() };
  },
  hostActions: {
    spin: async (_payload, { room, slide }) => {
      if (room.phase !== "show") return { ok: false, reason: "wrong_slide" };
      const excluded = new Set(excludedIds(room));
      const eligible = [...room.participants.values()].filter(
        (p) => !excluded.has(p.id),
      );
      const winnerId = pickSpinnerWinner(
        eligible.map((p) => p.id),
        (min, max) => randomInt(min, max),
      );
      if (!winnerId) return { ok: false, reason: "no_eligible" };
      const winner = room.participants.get(winnerId);
      const result: SpinResultPayload = {
        slideId: slide.id,
        winnerId,
        winnerName: winner?.displayName ?? "",
        eligibleIds: eligible.map((p) => p.id),
        excludedIds: [...excluded],
        spunAt: Date.now(),
      };
      return { ok: true, event: { name: "spin_result", data: result } };
    },
    spin_remove: async (payload, { room }) => {
      const parsed = spinRemoveActionSchema.safeParse(payload);
      if (!parsed.success) return { ok: false, reason: "invalid" };
      if (!room.participants.has(parsed.data.participantId)) {
        return { ok: false, reason: "not_found" };
      }
      const excluded = new Set(excludedIds(room));
      excluded.add(parsed.data.participantId);
      return { ok: true, slideState: { [SPINNER_EXCLUDED_KEY]: [...excluded] } };
    },
  },
};

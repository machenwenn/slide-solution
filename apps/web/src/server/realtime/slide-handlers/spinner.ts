import { randomInt } from "node:crypto";
import {
  aggregateSpinner,
  pickSpinnerWinner,
  SPINNER_EXCLUDED_KEY,
  spinRemoveActionSchema,
  type SpinResultPayload,
} from "@slide-solution/shared";
import { connectedParticipants, type RoomRuntime } from "../store";
import type { SlideHandler } from "./types";

// Spinner wheel: the server draws the winner uniformly at random among the
// participants not yet excluded on this slide; clients only animate. The
// draw is broadcast as a slide:event named "spin_result".

function excludedIds(room: RoomRuntime): string[] {
  const v = room.slideState[SPINNER_EXCLUDED_KEY];
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
}

export function restoreSpinnerEligibility(room: RoomRuntime, participantId: string): void {
  if (room.navigationMode !== "live") return;
  const excluded = excludedIds(room);
  if (!excluded.includes(participantId)) return;
  room.slideState = {
    ...room.slideState,
    [SPINNER_EXCLUDED_KEY]: excluded.filter((id) => id !== participantId),
  };
}

export const spinnerHandler: SlideHandler = {
  buildResults({ slide }) {
    return Promise.resolve({ slideId: slide.id, aggregate: aggregateSpinner() });
  },
  hostActions: {
    spin: (_payload, { room, slide }) => {
      if (room.phase !== "show") return Promise.resolve({ ok: false, reason: "wrong_slide" } as const);
      const excluded = new Set(excludedIds(room));
      const eligible = connectedParticipants(room).filter((p) => !excluded.has(p.id));
      const winnerId = pickSpinnerWinner(
        eligible.map((p) => p.id),
        (min, max) => randomInt(min, max),
      );
      if (!winnerId) return Promise.resolve({ ok: false, reason: "no_eligible" } as const);
      const winner = room.participants.get(winnerId);
      const result: SpinResultPayload = {
        slideId: slide.id,
        winnerId,
        winnerName: winner?.displayName ?? "",
        eligibleIds: eligible.map((p) => p.id),
        excludedIds: [...excluded],
        spunAt: Date.now(),
      };
      return Promise.resolve({ ok: true, event: { name: "spin_result", data: result } } as const);
    },
    spin_remove: (payload, { room }) => {
      const parsed = spinRemoveActionSchema.safeParse(payload);
      if (!parsed.success) return Promise.resolve({ ok: false, reason: "invalid" } as const);
      if (!room.participants.has(parsed.data.participantId)) {
        return Promise.resolve({ ok: false, reason: "not_found" } as const);
      }
      const excluded = new Set(excludedIds(room));
      excluded.add(parsed.data.participantId);
      return Promise.resolve({ ok: true, slideState: { [SPINNER_EXCLUDED_KEY]: [...excluded] } } as const);
    },
  },
};

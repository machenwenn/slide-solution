import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Server } from "socket.io";

const mocks = vi.hoisted(() => ({
  buildResults: vi.fn(),
  reloadRoomScores: vi.fn(),
}));

vi.mock("../slide-handlers", () => ({
  getSlideHandler: () => ({ buildResults: mocks.buildResults }),
}));

vi.mock("../slide-handlers/score-attribution", () => ({
  reloadRoomScores: mocks.reloadRoomScores,
}));

vi.mock("./persistence-service", () => ({
  currentSlideProgress: () => undefined,
  persistRoomProgress: vi.fn().mockResolvedValue(undefined),
  updateSlideProgress: vi.fn(),
}));

import { SOCKET_EVENTS } from "@slide-solution/shared";
import type { RoomRuntime } from "../store";
import { emitResults } from "./broadcast-service";

beforeEach(() => {
  vi.clearAllMocks();
  mocks.buildResults.mockResolvedValue({
    slideId: "slide-1",
    aggregate: { type: "pickanswer", total: 0 },
  });
  mocks.reloadRoomScores.mockResolvedValue(undefined);
});

describe("emitResults publication failures", () => {
  it("reloads scores from Postgres after a post-commit publish error", async () => {
    const room = {
      sessionId: "session-1",
      slides: [{ id: "slide-1", type: "pickanswer" }],
      answers: new Map(),
      participants: new Map(),
      slideShownAt: 1000,
      status: "running",
      phase: "reveal",
      slideIndex: 0,
      phaseEndsAt: null,
      startedAt: 1000,
    } as unknown as RoomRuntime;
    const emit = vi.fn(() => {
      throw new Error("publish failed");
    });
    const io = { to: () => ({ emit }) } as unknown as Server;
    const errorLog = vi.spyOn(console, "error").mockImplementation(() => {});

    await expect(emitResults(io, room, 0)).resolves.toBeUndefined();

    expect(emit).toHaveBeenCalledWith(SOCKET_EVENTS.RESULTS, expect.anything());
    expect(mocks.reloadRoomScores).toHaveBeenCalledWith(room);
    expect(errorLog).toHaveBeenCalledWith(
      "Results publication failed; scores reloaded from Postgres",
      expect.any(Error),
    );
  });
});

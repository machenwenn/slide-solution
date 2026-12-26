import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Regression tests for armRoomTimer's early-tick re-arm (timer-service).
// A tick can fire a fraction before its wall-clock deadline (Node truncates
// fractional setTimeout delays and the monotonic timer clock can lead
// Date.now()); the machine refuses it and the timer must re-arm instead of
// leaving the slide answerable past its deadline. session-engine and the
// room store are mocked so the timing is fully deterministic (fake timers).

const mocks = vi.hoisted(() => ({
  applyIntent: vi.fn(),
  getRoom: vi.fn(),
}));

vi.mock("./session-engine", () => ({ applyIntent: mocks.applyIntent }));
vi.mock("../store", () => ({
  listRooms: () => [],
  getRoom: mocks.getRoom,
}));

import { armRoomTimer } from "./timer-service";
import type { RoomRuntime } from "../store";

function fakeRoom(overrides: Partial<RoomRuntime> = {}): RoomRuntime {
  return {
    pin: "424242",
    sessionId: "sess1",
    phase: "show",
    slideIndex: 0,
    slides: [{ id: "slide1" }],
    phaseEndsAt: Date.now() + 50,
    timerHandle: null,
    ...overrides,
  } as unknown as RoomRuntime;
}

describe("armRoomTimer", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    mocks.applyIntent.mockReset();
    mocks.getRoom.mockReset();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("does not re-arm when the tick is applied", async () => {
    const room = fakeRoom();
    mocks.getRoom.mockReturnValue(room);
    mocks.applyIntent.mockResolvedValue(true);
    armRoomTimer({} as never, room, room.phaseEndsAt as number);
    await vi.advanceTimersByTimeAsync(500);
    expect(mocks.applyIntent).toHaveBeenCalledTimes(1);
    expect(mocks.applyIntent).toHaveBeenCalledWith(expect.anything(), room, "tick", expect.any(Function));
  });

  it("re-arms when the tick is refused early and stops once applied", async () => {
    const room = fakeRoom();
    mocks.getRoom.mockReturnValue(room);
    mocks.applyIntent.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    armRoomTimer({} as never, room, room.phaseEndsAt as number);
    await vi.advanceTimersByTimeAsync(50);
    // First firing refused (early) → re-armed for the remaining delay.
    expect(mocks.applyIntent).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(500);
    // The re-armed tick applied; no further re-arm.
    expect(mocks.applyIntent).toHaveBeenCalledTimes(2);
  });

  it("keeps re-arming while the tick keeps being refused early", async () => {
    const room = fakeRoom();
    mocks.getRoom.mockReturnValue(room);
    mocks.applyIntent.mockResolvedValue(false);
    armRoomTimer({} as never, room, room.phaseEndsAt as number);
    await vi.advanceTimersByTimeAsync(50);
    expect(mocks.applyIntent.mock.calls.length).toBeGreaterThanOrEqual(1);
    const callsAfterFirst = mocks.applyIntent.mock.calls.length;
    await vi.advanceTimersByTimeAsync(50);
    // Still refused (mock always false) but still re-arming while live+show.
    expect(mocks.applyIntent.mock.calls.length).toBeGreaterThan(callsAfterFirst);
  });

  it("never re-arms a room that was removed from the store", async () => {
    const room = fakeRoom();
    mocks.getRoom.mockReturnValue(undefined); // room gone (process death, end)
    mocks.applyIntent.mockResolvedValue(false);
    armRoomTimer({} as never, room, room.phaseEndsAt as number);
    await vi.advanceTimersByTimeAsync(1000);
    expect(mocks.applyIntent).toHaveBeenCalledTimes(1);
  });

  it("never re-arms a room that left the show phase", async () => {
    const room = fakeRoom({ phase: "locked", phaseEndsAt: null });
    mocks.getRoom.mockReturnValue(room);
    mocks.applyIntent.mockResolvedValue(false);
    armRoomTimer({} as never, room, Date.now() + 50);
    await vi.advanceTimersByTimeAsync(1000);
    expect(mocks.applyIntent).toHaveBeenCalledTimes(1);
  });

  it("drops a timer whose slide changed before execution", async () => {
    const room = fakeRoom();
    mocks.getRoom.mockReturnValue(room);
    mocks.applyIntent.mockImplementation(
      (_io: unknown, _room: unknown, _intent: unknown, guard: () => boolean) =>
        Promise.resolve(guard()),
    );
    armRoomTimer({} as never, room, room.phaseEndsAt as number);
    const slide = room.slides[0];
    if (!slide) throw new Error("Missing slide fixture");
    slide.id = "slide2";

    await vi.advanceTimersByTimeAsync(50);

    expect(mocks.applyIntent).toHaveBeenCalledTimes(1);
    expect(room.timerHandle).toBeNull();
  });
});

import { describe, expect, it } from "vitest";

import { SESSION_AUDIO, type MusicForPhase } from "@slide-solution/shared";
import { SessionAudioController, type AudioSource } from "./session-audio-controller";

type AudioEventType = "ended" | "loadedmetadata";

class FakeAudioSource implements AudioSource {
  src = "";
  loop = false;
  preload = "";
  readyState = 1;
  playCalls = 0;
  pauseCalls = 0;
  loadCalls = 0;
  currentTimeSets = 0;
  playImplementation: () => Promise<void> = () => Promise.resolve();
  private time = 0;
  private readonly listeners: Record<AudioEventType, Set<() => void>> = {
    ended: new Set(),
    loadedmetadata: new Set(),
  };

  get currentTime(): number {
    return this.time;
  }

  set currentTime(value: number) {
    this.time = value;
    this.currentTimeSets += 1;
  }

  play(): Promise<void> {
    this.playCalls += 1;
    return this.playImplementation();
  }

  pause(): void {
    this.pauseCalls += 1;
  }

  load(): void {
    this.loadCalls += 1;
  }

  removeAttribute(_name: "src"): void {
    this.src = "";
  }

  addEventListener(type: AudioEventType, listener: () => void): void {
    this.listeners[type].add(listener);
  }

  removeEventListener(type: AudioEventType, listener: () => void): void {
    this.listeners[type].delete(listener);
  }

  emit(type: AudioEventType): void {
    for (const listener of this.listeners[type]) listener();
  }
}

function deferred(): {
  promise: Promise<void>;
  resolve: () => void;
  reject: (reason: Error) => void;
} {
  let resolve!: () => void;
  let reject!: (reason: Error) => void;
  const promise = new Promise<void>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function setup(
  configure?: (source: FakeAudioSource) => void,
  preloadUrl: string | null = null,
) {
  const sources: FakeAudioSource[] = [];
  const blocked: boolean[] = [];
  const controller = new SessionAudioController((_url) => {
    const source = new FakeAudioSource();
    configure?.(source);
    sources.push(source);
    return source;
  }, (value) => blocked.push(value), preloadUrl);
  return { sources, blocked, controller };
}

function sourceAt(sources: FakeAudioSource[], index: number): FakeAudioSource {
  const source = sources[index];
  if (!source) throw new Error(`Missing fake audio source ${index}`);
  return source;
}

const slide: MusicForPhase = { url: SESSION_AUDIO.slide, loop: true };
const reveal: MusicForPhase = { url: SESSION_AUDIO.reveal, loop: false };
const countdown: MusicForPhase = {
  url: SESSION_AUDIO.countdown,
  loop: false,
  offsetSeconds: 0,
};

async function flush(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
}

describe("SessionAudioController", () => {
  it("does not restart an unchanged occurrence but distinguishes a new question", async () => {
    const { sources, controller } = setup();
    controller.update("question-1", slide);
    controller.update("question-1", { ...slide });
    await flush();
    expect(sources).toHaveLength(1);
    expect(sourceAt(sources, 0).playCalls).toBe(1);
    expect(sourceAt(sources, 0).loop).toBe(true);
    controller.update("question-2", slide);
    await flush();
    expect(sources).toHaveLength(2);
    expect(sourceAt(sources, 1).playCalls).toBe(1);
  });

  it("stops on silence and isolates a late countdown promise from reveal", async () => {
    const pending = deferred();
    const { sources, controller } = setup((source) => {
      source.playImplementation = () => pending.promise;
    });
    controller.update("question-1", { ...countdown, offsetSeconds: 2.7 }, () => 2300);
    controller.update("question-1", null);
    controller.update("reveal-1", reveal);
    pending.resolve();
    await flush();
    expect(sourceAt(sources, 0).pauseCalls).toBe(2);
    expect(sourceAt(sources, 1).pauseCalls).toBe(0);
    expect(sourceAt(sources, 1).playCalls).toBe(1);
  });

  it("retries only while autoplay is blocked", async () => {
    const { sources, blocked, controller } = setup((source) => {
      source.playImplementation = () => Promise.reject(new Error("blocked"));
    });
    controller.update("lobby", { url: SESSION_AUDIO.lobby, loop: true });
    await flush();
    expect(blocked).toEqual([true]);
    sourceAt(sources, 0).playImplementation = () => Promise.resolve();
    controller.retry();
    await flush();
    controller.retry();
    expect(sourceAt(sources, 0).playCalls).toBe(2);
    expect(blocked).toEqual([true, false]);
  });

  it("never replays a consumed reveal for the same occurrence", async () => {
    const { sources, controller } = setup();
    controller.update("reveal-1", reveal);
    await flush();
    sourceAt(sources, 0).emit("ended");
    controller.retry();
    controller.update("reveal-1", reveal);
    expect(sourceAt(sources, 0).playCalls).toBe(1);
    controller.update("reveal-2", reveal);
    await flush();
    expect(sources).toHaveLength(2);
    expect(sourceAt(sources, 1).playCalls).toBe(1);
  });

  it("does not replay a started one-shot after a reconnect silence", async () => {
    const { sources, controller } = setup();
    controller.update("reveal-1", reveal);
    await flush();
    controller.update("reveal-1", null);
    controller.update("reveal-1", reveal);
    await flush();
    expect(sources).toHaveLength(1);
    expect(sourceAt(sources, 0).playCalls).toBe(1);
  });

  it("starts at the latest offset and only corrects significant drift", async () => {
    let remainingMs = 2300;
    const getRemainingMs = () => remainingMs;
    const { sources, controller } = setup();
    controller.update("question-1", { ...countdown, offsetSeconds: 2.7 }, getRemainingMs);
    await flush();
    const source = sourceAt(sources, 0);
    expect(source.playCalls).toBe(1);
    expect(source.currentTime).toBeCloseTo(2.7, 9);
    const initialSets = source.currentTimeSets;
    remainingMs = 2200;
    controller.update("question-1", { ...countdown, offsetSeconds: 2.8 }, getRemainingMs);
    expect(source.playCalls).toBe(1);
    expect(source.currentTimeSets).toBe(initialSets);
    remainingMs = 1800;
    controller.update("question-1", { ...countdown, offsetSeconds: 3.2 }, getRemainingMs);
    expect(source.playCalls).toBe(1);
    expect(source.currentTime).toBeCloseTo(3.2, 9);
    expect(source.currentTimeSets).toBe(initialSets + 1);
  });

  it("recalculates the position when metadata and play resolve late", async () => {
    const pending = deferred();
    let remainingMs = 5000;
    const getRemainingMs = () => remainingMs;
    const { sources, controller } = setup((source) => {
      source.readyState = 0;
      source.playImplementation = () => pending.promise;
    });
    controller.update("question-1", countdown, getRemainingMs);
    const source = sourceAt(sources, 0);
    expect(source.currentTimeSets).toBe(0);
    remainingMs = 2300;
    controller.update("question-1", { ...countdown, offsetSeconds: 2.7 }, getRemainingMs);
    expect(source.currentTimeSets).toBe(0);
    source.readyState = 1;
    source.emit("loadedmetadata");
    expect(source.currentTime).toBeCloseTo(2.7, 9);
    remainingMs = 1800;
    pending.resolve();
    await flush();
    expect(source.currentTime).toBeCloseTo(3.2, 9);
    expect(source.playCalls).toBe(1);
  });

  it("preloads, consumes, and replaces the countdown source", async () => {
    const { sources, controller } = setup(undefined, SESSION_AUDIO.countdown);
    expect(sources).toHaveLength(1);
    expect(sourceAt(sources, 0).loadCalls).toBe(1);
    controller.update("question-1", slide);
    expect(sources).toHaveLength(2);
    controller.update("question-1", { ...countdown, offsetSeconds: 2.7 }, () => 2300);
    await flush();
    expect(sources).toHaveLength(2);
    expect(sourceAt(sources, 0).playCalls).toBe(1);
    expect(sourceAt(sources, 0).currentTime).toBeCloseTo(2.7, 9);
    expect(sourceAt(sources, 1).pauseCalls).toBe(2);
    controller.update("question-1", null);
    expect(sources).toHaveLength(3);
    expect(sourceAt(sources, 2).loadCalls).toBe(1);
    controller.destroy();
    expect(sourceAt(sources, 2).pauseCalls).toBe(1);
    expect(sourceAt(sources, 2).loadCalls).toBe(1);
    expect(sourceAt(sources, 2).src).toBe("");
  });

  it("uses the latest countdown position when autoplay unblocks", async () => {
    let remainingMs = 5000;
    let blocked = true;
    const getRemainingMs = () => remainingMs;
    const { sources, blocked: blockedChanges, controller } = setup((source) => {
      source.playImplementation = () =>
        blocked ? Promise.reject(new Error("blocked")) : Promise.resolve();
    });
    controller.update("question-1", countdown, getRemainingMs);
    await flush();
    expect(blockedChanges).toEqual([true]);
    remainingMs = 2300;
    controller.update("question-1", { ...countdown, offsetSeconds: 2.7 }, getRemainingMs);
    remainingMs = 1800;
    blocked = false;
    controller.retry();
    await flush();
    controller.retry();
    const source = sourceAt(sources, 0);
    expect(source.playCalls).toBe(2);
    expect(source.currentTime).toBeCloseTo(3.2, 9);
    expect(blockedChanges).toEqual([true, false]);
  });

  it("invalidates a delayed countdown at expiry", async () => {
    const pending = deferred();
    let remainingMs = 2300;
    const getRemainingMs = () => remainingMs;
    const { sources, controller } = setup((source) => {
      source.playImplementation = () => pending.promise;
    });
    controller.update("question-1", { ...countdown, offsetSeconds: 2.7 }, getRemainingMs);
    remainingMs = 0;
    controller.update("question-1", null, getRemainingMs);
    pending.resolve();
    await flush();
    const source = sourceAt(sources, 0);
    expect(source.pauseCalls).toBe(2);
    expect(source.src).toBe("");
    expect(sources).toHaveLength(1);
  });

  it("stops and invalidates the current source on destroy", async () => {
    const pending = deferred();
    const { sources, controller } = setup((source) => {
      source.playImplementation = () => pending.promise;
    });
    controller.update("question-1", slide);
    controller.destroy();
    pending.resolve();
    await flush();
    controller.retry();
    expect(sourceAt(sources, 0).pauseCalls).toBe(2);
    expect(sourceAt(sources, 0).playCalls).toBe(1);
  });
});

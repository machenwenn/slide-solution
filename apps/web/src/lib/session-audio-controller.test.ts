import { describe, expect, it } from "vitest";

import type { MusicForPhase } from "@slide-solution/shared";
import { SessionAudioController, type AudioSource } from "./session-audio-controller";

class FakeAudioSource implements AudioSource {
  loop = false;
  playCalls = 0;
  pauseCalls = 0;
  playImplementation: () => Promise<void> = () => Promise.resolve();
  private readonly listeners = new Set<() => void>();

  play(): Promise<void> {
    this.playCalls += 1;
    return this.playImplementation();
  }

  pause(): void {
    this.pauseCalls += 1;
  }

  addEventListener(_type: "ended", listener: () => void): void {
    this.listeners.add(listener);
  }

  removeEventListener(_type: "ended", listener: () => void): void {
    this.listeners.delete(listener);
  }

  emitEnded(): void {
    for (const listener of this.listeners) listener();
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

function setup(configure?: (source: FakeAudioSource) => void) {
  const sources: FakeAudioSource[] = [];
  const blocked: boolean[] = [];
  const controller = new SessionAudioController((_url) => {
    const source = new FakeAudioSource();
    configure?.(source);
    sources.push(source);
    return source;
  }, (value) => blocked.push(value));
  return { sources, blocked, controller };
}

function sourceAt(sources: FakeAudioSource[], index: number): FakeAudioSource {
  const source = sources[index];
  if (!source) throw new Error(`Missing fake audio source ${index}`);
  return source;
}

const slide: MusicForPhase = { url: "/audio/slide.wav", loop: true };
const reveal: MusicForPhase = { url: "/audio/reveal.wav", loop: false };

async function flush(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
}

describe("SessionAudioController", () => {
  it("does not restart an unchanged occurrence", async () => {
    const { sources, controller } = setup();
    controller.update("question-1", slide);
    controller.update("question-1", { ...slide });
    await flush();
    expect(sources).toHaveLength(1);
    expect(sources[0]?.playCalls).toBe(1);
    expect(sources[0]?.loop).toBe(true);
  });

  it("stops on silence and isolates late play promises from the next source", async () => {
    const pending = deferred();
    const { sources, controller } = setup((source) => {
      source.playImplementation = () => pending.promise;
    });
    controller.update("question-1", slide);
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
    controller.update("lobby", { url: "/audio/lobby.wav", loop: true });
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
    sourceAt(sources, 0).emitEnded();
    controller.retry();
    controller.update("reveal-1", reveal);
    expect(sourceAt(sources, 0).playCalls).toBe(1);
    controller.update("reveal-2", reveal);
    await flush();
    expect(sources).toHaveLength(2);
    expect(sourceAt(sources, 1).playCalls).toBe(1);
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

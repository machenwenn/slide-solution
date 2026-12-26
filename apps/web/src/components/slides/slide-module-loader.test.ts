import { describe, expect, it } from "vitest";
import { resolveSlideModule } from "./slide-module-loader";

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: Error) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

describe("resolveSlideModule", () => {
  it("ignores a previous slide module that resolves after the current slide", async () => {
    const previous = deferred<string>();
    const current = deferred<string>();
    let previousActive = true;
    const previousResult = resolveSlideModule("slide-a", () => previous.promise, () => previousActive);
    previousActive = false;
    const currentResult = resolveSlideModule("slide-b", () => current.promise, () => true);

    current.resolve("editor-b");
    previous.resolve("editor-a");

    await expect(previousResult).resolves.toEqual({ status: "stale", slideId: "slide-a" });
    await expect(currentResult).resolves.toEqual({
      status: "ready",
      slideId: "slide-b",
      module: "editor-b",
    });
  });

  it("reports a current load failure without exposing the previous slide", async () => {
    const failure = deferred<string>();
    const result = resolveSlideModule("slide-b", () => failure.promise, () => true);
    failure.reject(new Error("chunk unavailable"));
    await expect(result).resolves.toEqual({ status: "error", slideId: "slide-b" });
  });

  it("ignores a stale load failure", async () => {
    const failure = deferred<string>();
    let active = true;
    const result = resolveSlideModule("slide-a", () => failure.promise, () => active);
    active = false;
    failure.reject(new Error("obsolete chunk failure"));
    await expect(result).resolves.toEqual({ status: "stale", slideId: "slide-a" });
  });
});

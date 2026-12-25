import { describe, expect, it } from "vitest";
import {
  mergeLibraryPages,
  parseMediaLibraryPage,
  requestMediaLibraryPage,
  type MediaPickerFetcher,
} from "./library-api";
import {
  mediaPickerCallbacksFixture,
  mediaPickerImageFixture,
  mediaPickerImagesFixture,
} from "./testing/fixtures";

function requestUrl(input: RequestInfo | URL | undefined): string {
  if (typeof input === "string") return input;
  if (input instanceof URL) return input.href;
  return input?.url ?? "";
}

describe("media library API", () => {
  it("loads the first page with private, non-cached credentials and strips internal fields", async () => {
    const calls: { readonly input: RequestInfo | URL; readonly init?: RequestInit }[] = [];
    const fetcher: MediaPickerFetcher = (input, init) => {
      calls.push({ input, init });
      return Promise.resolve(Response.json({
        items: [{
          ...mediaPickerImageFixture,
          storageKey: "private-key",
          path: "private-path",
          notes: "private-note",
        }],
        nextCursor: "next page",
      }));
    };
    const controller = new AbortController();
    const page = await requestMediaLibraryPage(fetcher, null, controller.signal);
    expect(requestUrl(calls[0]?.input)).toBe("/api/media/library?limit=24");
    expect(calls[0]?.init).toMatchObject({
      method: "GET",
      credentials: "same-origin",
      cache: "no-store",
      signal: controller.signal,
    });
    expect(page).toEqual({ items: [mediaPickerImageFixture], nextCursor: "next page" });
    expect(page.items[0]).not.toHaveProperty("storageKey");
    expect(page.items[0]).not.toHaveProperty("path");
    expect(page.items[0]).not.toHaveProperty("notes");
  });

  it("encodes the keyset cursor on subsequent requests", async () => {
    let requested = "";
    const fetcher: MediaPickerFetcher = (input) => {
      requested = requestUrl(input);
      return Promise.resolve(Response.json({ items: [], nextCursor: null }));
    };
    await requestMediaLibraryPage(fetcher, "next cursor/&", new AbortController().signal);
    expect(requested).toBe("/api/media/library?limit=24&cursor=next+cursor%2F%26");
  });

  it("surfaces API error codes and rejects malformed success payloads", async () => {
    const denied: MediaPickerFetcher = () => Promise.resolve(Response.json(
      { error: { code: "MEDIA_UNAUTHORIZED" } },
      { status: 401 },
    ));
    await expect(requestMediaLibraryPage(denied, null, new AbortController().signal))
      .rejects.toThrow("MEDIA_UNAUTHORIZED");
    expect(() => parseMediaLibraryPage({
      items: [{ ...mediaPickerImageFixture, width: 0 }],
      nextCursor: null,
    })).toThrow("MEDIA_IMPORT_FAILED");
    expect(() => parseMediaLibraryPage({ items: [], nextCursor: 42 })).toThrow("MEDIA_IMPORT_FAILED");
  });

  it("passes the abort signal through to the simulated response", async () => {
    const controller = new AbortController();
    const aborted = new DOMException("Aborted", "AbortError");
    const fetcher: MediaPickerFetcher = (_input, init) => {
      expect(init?.signal).toBe(controller.signal);
      return Promise.reject(aborted);
    };
    await expect(requestMediaLibraryPage(fetcher, null, controller.signal)).rejects.toBe(aborted);
  });

  it("merges simulated pages once per assetId without reordering existing items", async () => {
    const signal = new AbortController().signal;
    const first = await mediaPickerCallbacksFixture.onLoadLibrary(null, signal);
    const second = await mediaPickerCallbacksFixture.onLoadLibrary(first.nextCursor, signal);
    const merged = mergeLibraryPages(
      mergeLibraryPages([], first.items),
      [first.items[1] ?? mediaPickerImageFixture, ...second.items],
    );
    expect(merged.map((image) => image.assetId)).toEqual(["image-1", "image-2", "image-3"]);
    expect(merged).toHaveLength(mediaPickerImagesFixture.length);
    expect(new Set(merged.map((image) => image.assetId)).size).toBe(merged.length);
  });
});

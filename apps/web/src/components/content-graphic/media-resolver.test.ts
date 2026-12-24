import { afterEach, describe, expect, it, vi } from "vitest";
import {
  clearGraphicMediaDescriptorCache,
  createGraphicMediaResolver,
  graphicMediaUrl,
  rememberGraphicMediaDescriptor,
} from "./media-resolver";

afterEach(() => {
  clearGraphicMediaDescriptorCache();
  vi.unstubAllGlobals();
});

describe("graphic media resolver", () => {
  it("uses owner authorization in the editor and session authorization in public surfaces", () => {
    expect(graphicMediaUrl("media 1", { surface: "editor" })).toBe("/api/media/media%201");
    expect(graphicMediaUrl("media-1", {
      surface: "projector",
      pin: "123456",
      slideId: "slide-1",
      sessionId: "session-1",
    })).toBe("/api/media/media-1?pin=123456&slideId=slide-1&sessionId=session-1");
    expect(graphicMediaUrl("media-1", { surface: "player" })).toBeNull();
  });

  it("returns normalized dimensions and the authorized URL from HEAD", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, {
      status: 200,
      headers: {
        "Content-Type": "image/webp",
        "X-Media-Width": "1920",
        "X-Media-Height": "1080",
      },
    }));
    vi.stubGlobal("fetch", fetchMock);
    const resolve = createGraphicMediaResolver({ surface: "editor" });
    await expect(resolve("media-1", "editor")).resolves.toEqual({
      assetId: "media-1",
      width: 1920,
      height: 1080,
      mime: "image/webp",
      url: "/api/media/media-1",
    });
    expect(fetchMock).toHaveBeenCalledWith("/api/media/media-1", {
      method: "HEAD",
      credentials: "same-origin",
      cache: "no-store",
    });
  });

  it("rejects malformed import descriptors", () => {
    expect(rememberGraphicMediaDescriptor({ assetId: "media-1", width: 0, height: 900, mime: "image/webp" })).toBe(false);
    expect(rememberGraphicMediaDescriptor({ assetId: "", width: 1600, height: 900, mime: "image/webp" })).toBe(false);
  });

  it("reuses normalized import descriptors without another HEAD request", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    rememberGraphicMediaDescriptor({ assetId: "media-1", width: 1600, height: 900, mime: "image/webp" });
    const resolve = createGraphicMediaResolver({ surface: "editor" });
    await expect(resolve("media-1", "editor")).resolves.toEqual({
      assetId: "media-1",
      width: 1600,
      height: 900,
      mime: "image/webp",
      url: "/api/media/media-1",
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("fails closed on authorization errors and invalid descriptors", async () => {
    vi.stubGlobal("fetch", vi.fn()
      .mockResolvedValueOnce(new Response(null, { status: 404 }))
      .mockResolvedValueOnce(new Response(null, { status: 200, headers: { "Content-Type": "image/png" } })));
    const resolve = createGraphicMediaResolver({ surface: "editor" });
    await expect(resolve("media-1", "editor")).resolves.toBeNull();
    await expect(resolve("media-1", "editor")).resolves.toBeNull();
  });
});

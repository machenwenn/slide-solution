import { afterEach, describe, expect, it, vi } from "vitest";
import {
  clearGraphicMediaDescriptorCache,
  createGraphicMediaResolver,
  GRAPHIC_MEDIA_CACHE_LIMIT,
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

  it("does not cache failed reads and recovers on a later attempt", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(null, { status: 404 }))
      .mockResolvedValueOnce(new Response(null, { status: 200, headers: { "Content-Type": "image/png" } }))
      .mockResolvedValueOnce(new Response(null, {
        status: 200,
        headers: { "Content-Type": "image/png", "X-Media-Width": "1600", "X-Media-Height": "900" },
      }));
    vi.stubGlobal("fetch", fetchMock);
    const resolve = createGraphicMediaResolver({ surface: "editor" });
    await expect(resolve("media-1", "editor")).resolves.toBeNull();
    await expect(resolve("media-1", "editor")).resolves.toBeNull();
    await expect(resolve("media-1", "editor")).resolves.toMatchObject({ width: 1600, height: 900 });
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("isolates cached descriptors by access context and creates each authorized URL per request", async () => {
    const ownerRequest = { surface: "editor", slideId: "slide-1" } as const;
    rememberGraphicMediaDescriptor({
      assetId: "media-1",
      width: 1600,
      height: 900,
      mime: "image/png",
    }, ownerRequest);
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(null, { status: 404 }))
      .mockResolvedValueOnce(new Response(null, {
        status: 200,
        headers: { "Content-Type": "image/png", "X-Media-Width": "1600", "X-Media-Height": "900" },
      }));
    vi.stubGlobal("fetch", fetchMock);
    await expect(createGraphicMediaResolver(ownerRequest)("media-1", "editor")).resolves.toMatchObject({
      url: "/api/media/media-1",
    });
    expect(fetchMock).not.toHaveBeenCalled();
    await expect(createGraphicMediaResolver({
      surface: "editor",
      slideId: "slide-2",
    })("media-1", "editor")).resolves.toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await expect(createGraphicMediaResolver({
      surface: "projector",
      pin: "123456",
      slideId: "slide-1",
      sessionId: "session-1",
    })("media-1", "projector")).resolves.toMatchObject({
      url: "/api/media/media-1?pin=123456&slideId=slide-1&sessionId=session-1",
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("evicts the least recently used descriptor beyond 128 entries", async () => {
    const request = { surface: "editor", slideId: "slide-1" } as const;
    for (let index = 0; index < GRAPHIC_MEDIA_CACHE_LIMIT + 2; index += 1) {
      rememberGraphicMediaDescriptor({
        assetId: `media-${index}`,
        width: 1600,
        height: 900,
        mime: "image/png",
      }, request);
    }
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, {
      status: 200,
      headers: { "Content-Type": "image/png", "X-Media-Width": "1600", "X-Media-Height": "900" },
    }));
    vi.stubGlobal("fetch", fetchMock);
    const resolve = createGraphicMediaResolver(request);
    await expect(resolve("media-0", "editor")).resolves.toMatchObject({ assetId: "media-0" });
    await expect(resolve(`media-${GRAPHIC_MEDIA_CACHE_LIMIT + 1}`, "editor")).resolves.toMatchObject({
      assetId: `media-${GRAPHIC_MEDIA_CACHE_LIMIT + 1}`,
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("clears one context without evicting another and supports full identity cleanup", async () => {
    const first = { surface: "editor", slideId: "slide-1" } as const;
    const second = { surface: "editor", slideId: "slide-2" } as const;
    for (const request of [first, second]) {
      rememberGraphicMediaDescriptor({
        assetId: "media-1",
        width: 1600,
        height: 900,
        mime: "image/png",
      }, request);
    }
    clearGraphicMediaDescriptorCache(first);
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, {
      status: 200,
      headers: { "Content-Type": "image/png", "X-Media-Width": "1600", "X-Media-Height": "900" },
    }));
    vi.stubGlobal("fetch", fetchMock);
    await expect(createGraphicMediaResolver(first)("media-1", "editor")).resolves.toMatchObject({
      assetId: "media-1",
    });
    await expect(createGraphicMediaResolver(second)("media-1", "editor")).resolves.toMatchObject({
      assetId: "media-1",
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    clearGraphicMediaDescriptorCache();
    await expect(createGraphicMediaResolver(second)("media-1", "editor")).resolves.toMatchObject({
      assetId: "media-1",
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("keeps different asset identities independent within one context", async () => {
    const request = { surface: "editor", slideId: "slide-1" } as const;
    rememberGraphicMediaDescriptor({ assetId: "media-1", width: 100, height: 50, mime: "image/png" }, request);
    rememberGraphicMediaDescriptor({ assetId: "media-2", width: 200, height: 100, mime: "image/webp" }, request);
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const resolve = createGraphicMediaResolver(request);
    await expect(resolve("media-1", "editor")).resolves.toMatchObject({ width: 100, mime: "image/png" });
    await expect(resolve("media-2", "editor")).resolves.toMatchObject({ width: 200, mime: "image/webp" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("reuses owner descriptors in thumbnails without letting thumbnail cleanup evict them", async () => {
    const editor = { surface: "editor", slideId: "slide-1" } as const;
    const thumbnail = { surface: "thumbnail", slideId: "slide-1" } as const;
    rememberGraphicMediaDescriptor({
      assetId: "media-1",
      width: 1600,
      height: 900,
      mime: "image/png",
    }, editor);
    clearGraphicMediaDescriptorCache(thumbnail);
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    await expect(createGraphicMediaResolver(editor)("media-1", "editor")).resolves.toMatchObject({
      assetId: "media-1",
    });
    await expect(createGraphicMediaResolver(thumbnail)("media-1", "thumbnail")).resolves.toMatchObject({
      assetId: "media-1",
      url: "/api/media/media-1",
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("coalesces simultaneous reads for a repeated asset in one authorized context", async () => {
    let release!: (response: Response) => void;
    const response = new Promise<Response>((resolve) => { release = resolve; });
    const fetchMock = vi.fn(() => response);
    vi.stubGlobal("fetch", fetchMock);
    const resolve = createGraphicMediaResolver({ surface: "projector", pin: "123456", slideId: "slide-1" });
    const first = resolve("media-1", "projector");
    const second = resolve("media-1", "projector");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    release(new Response(null, {
      status: 200,
      headers: {
        "Content-Type": "image/png",
        "X-Media-Width": "1600",
        "X-Media-Height": "900",
      },
    }));
    await expect(first).resolves.toMatchObject({ assetId: "media-1" });
    await expect(second).resolves.toMatchObject({ assetId: "media-1" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("coalesces simultaneous editor and thumbnail reads for the same owner slide", async () => {
    const editor = { surface: "editor", slideId: "slide-1" } as const;
    const thumbnail = { surface: "thumbnail", slideId: "slide-1" } as const;
    let release!: (response: Response) => void;
    const response = new Promise<Response>((resolve) => { release = resolve; });
    const fetchMock = vi.fn(() => response);
    vi.stubGlobal("fetch", fetchMock);
    const editorRead = createGraphicMediaResolver(editor)("media-1", "editor");
    const thumbnailRead = createGraphicMediaResolver(thumbnail)("media-1", "thumbnail");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    release(new Response(null, {
      status: 200,
      headers: {
        "Content-Type": "image/png",
        "X-Media-Width": "1600",
        "X-Media-Height": "900",
      },
    }));
    await expect(editorRead).resolves.toMatchObject({ assetId: "media-1" });
    await expect(thumbnailRead).resolves.toMatchObject({ assetId: "media-1" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

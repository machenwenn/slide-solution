import { afterEach, describe, expect, it, vi } from "vitest";
import {
  clearGraphicMediaDescriptorCache,
  createGraphicMediaResolver,
  GRAPHIC_MEDIA_CACHE_LIMIT,
  graphicMediaUrl,
  rememberGraphicMediaDescriptor,
  rememberGraphicMediaDescriptors,
} from "./media-resolver";

afterEach(() => {
  clearGraphicMediaDescriptorCache();
  vi.unstubAllGlobals();
});

describe("graphic media resolver", () => {
  it("constructs stable URLs per surface", () => {
    expect(graphicMediaUrl("media 1", { surface: "editor" })).toBe("/api/media/media%201");
    expect(graphicMediaUrl("media-1", {
      surface: "projector",
      pin: "123456",
      slideId: "slide-1",
      sessionId: "session-1",
    })).toBe("/api/media/media-1?pin=123456&slideId=slide-1&sessionId=session-1");
    expect(graphicMediaUrl("media-1", { surface: "player" })).toBeNull();
  });

  it("returns normalized dimensions and the authorized URL from HEAD on cache miss", async () => {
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

  it("rejects malformed descriptors", () => {
    expect(rememberGraphicMediaDescriptor({ assetId: "media-1", width: 0, height: 900, mime: "image/webp" })).toBe(false);
    expect(rememberGraphicMediaDescriptor({ assetId: "", width: 1600, height: 900, mime: "image/webp" })).toBe(false);
  });

  it("reuses remembered descriptors without a HEAD request", async () => {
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

  it("shares descriptors across surfaces: cached in editor, reused on projector without HEAD", async () => {
    // Descriptors are intrinsic to the asset. A descriptor learned in the
    // editor (e.g. during import or library browse) is reused when the same
    // asset renders on a projector or player. The GET still enforces
    // authorization; only the HEAD probe is skipped.
    rememberGraphicMediaDescriptor({ assetId: "media-1", width: 1600, height: 900, mime: "image/png" });
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    await expect(createGraphicMediaResolver({
      surface: "projector",
      pin: "123456",
      slideId: "slide-1",
      sessionId: "session-1",
    })("media-1", "projector")).resolves.toEqual({
      assetId: "media-1",
      width: 1600,
      height: 900,
      mime: "image/png",
      url: "/api/media/media-1?pin=123456&slideId=slide-1&sessionId=session-1",
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("remembers a batch of descriptors at once", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const count = rememberGraphicMediaDescriptors([
      { assetId: "media-1", width: 100, height: 50, mime: "image/png" },
      { assetId: "media-2", width: 200, height: 100, mime: "image/webp" },
      { assetId: "media-3", width: 0, height: 0, mime: "" }, // invalid, skipped
    ]);
    expect(count).toBe(2);
    const resolve = createGraphicMediaResolver({ surface: "editor" });
    await expect(resolve("media-1", "editor")).resolves.toMatchObject({ width: 100 });
    await expect(resolve("media-2", "editor")).resolves.toMatchObject({ width: 200 });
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

  it("evicts the least recently used descriptor beyond the cache limit", async () => {
    for (let index = 0; index < GRAPHIC_MEDIA_CACHE_LIMIT + 2; index += 1) {
      rememberGraphicMediaDescriptor({
        assetId: `media-${index}`,
        width: 1600,
        height: 900,
        mime: "image/png",
      });
    }
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, {
      status: 200,
      headers: { "Content-Type": "image/png", "X-Media-Width": "1600", "X-Media-Height": "900" },
    }));
    vi.stubGlobal("fetch", fetchMock);
    const resolve = createGraphicMediaResolver({ surface: "editor" });
    // media-0 was evicted; resolving it requires a HEAD probe.
    await expect(resolve("media-0", "editor")).resolves.toMatchObject({ assetId: "media-0" });
    // The most recently written descriptor is still cached.
    await expect(resolve(`media-${GRAPHIC_MEDIA_CACHE_LIMIT + 1}`, "editor")).resolves.toMatchObject({
      assetId: `media-${GRAPHIC_MEDIA_CACHE_LIMIT + 1}`,
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("clears the full cache on demand", async () => {
    rememberGraphicMediaDescriptor({ assetId: "media-1", width: 1600, height: 900, mime: "image/png" });
    clearGraphicMediaDescriptorCache();
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, {
      status: 200,
      headers: { "Content-Type": "image/png", "X-Media-Width": "1600", "X-Media-Height": "900" },
    }));
    vi.stubGlobal("fetch", fetchMock);
    await expect(createGraphicMediaResolver({ surface: "editor" })("media-1", "editor"))
      .resolves.toMatchObject({ assetId: "media-1" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("keeps different asset identities independent", async () => {
    rememberGraphicMediaDescriptor({ assetId: "media-1", width: 100, height: 50, mime: "image/png" });
    rememberGraphicMediaDescriptor({ assetId: "media-2", width: 200, height: 100, mime: "image/webp" });
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const resolve = createGraphicMediaResolver({ surface: "editor" });
    await expect(resolve("media-1", "editor")).resolves.toMatchObject({ width: 100, mime: "image/png" });
    await expect(resolve("media-2", "editor")).resolves.toMatchObject({ width: 200, mime: "image/webp" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("coalesces simultaneous reads for the same asset across surfaces", async () => {
    let release!: (response: Response) => void;
    const response = new Promise<Response>((resolve) => { release = resolve; });
    const fetchMock = vi.fn(() => response);
    vi.stubGlobal("fetch", fetchMock);
    const editorRead = createGraphicMediaResolver({ surface: "editor" })('media-1', 'editor');
    const projectorRead = createGraphicMediaResolver({
      surface: "projector",
      pin: "123456",
      slideId: "slide-1",
    })('media-1', 'projector');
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
    await expect(projectorRead).resolves.toMatchObject({
      assetId: "media-1",
      url: "/api/media/media-1?pin=123456&slideId=slide-1",
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { MediaPickerDialog } from "./media-picker-dialog";
import {
  mediaPickerCallbacksFixture,
  mediaPickerCapabilitiesFixture,
  mediaPickerFormattersFixture,
  mediaPickerTextsFixture,
} from "./testing/fixtures";
import type { MediaPickerCapabilities } from "./types";
import {
  filesFromDrop,
  mediaPickerErrorMessage,
  nextTabIndex,
  validateFileSelection,
  type MediaPickerDropItem,
} from "./utils";

function imageFile(name = "photo.png", type = "image/png", size = 128): File {
  return new File([new Uint8Array(size)], name, { type });
}

function dropItem(
  file: File | null,
  kind = "file",
  entry: { readonly isFile: boolean; readonly isDirectory: boolean } | null = null,
): MediaPickerDropItem {
  return {
    kind,
    type: file?.type ?? "text/plain",
    getAsFile: () => file,
    webkitGetAsEntry: () => entry,
  };
}

describe("media picker tabs", () => {
  it("supports arrows, Home, and End with wrapping", () => {
    expect(nextTabIndex("ArrowRight", 0, 2)).toBe(1);
    expect(nextTabIndex("ArrowRight", 1, 2)).toBe(0);
    expect(nextTabIndex("ArrowLeft", 0, 2)).toBe(1);
    expect(nextTabIndex("Home", 1, 2)).toBe(0);
    expect(nextTabIndex("End", 0, 2)).toBe(1);
    expect(nextTabIndex("Enter", 0, 2)).toBeNull();
  });
});

describe("media picker file selection", () => {
  it.each(["photo.png", "photo.jpg", "photo.jpeg", "photo.webp", "photo.gif"])(
    "accepts a supported local file %s",
    (name) => {
      const mime = name.endsWith(".png")
        ? "image/png"
        : name.endsWith(".gif")
          ? "image/gif"
          : name.endsWith(".webp")
            ? "image/webp"
            : "image/jpeg";
      expect(validateFileSelection([imageFile(name, mime)], mediaPickerCapabilitiesFixture)).toMatchObject({
        ok: true,
      });
    },
  );

  it("uses the extension when a browser provides no MIME", () => {
    expect(validateFileSelection(
      [imageFile("photo.jpg", "")],
      mediaPickerCapabilitiesFixture,
    )).toMatchObject({ ok: true });
  });

  it("selects none of several dropped files", () => {
    expect(validateFileSelection(
      [imageFile("one.png"), imageFile("two.png")],
      mediaPickerCapabilitiesFixture,
    )).toEqual({ ok: false, error: "MEDIA_MULTIPLE_FILES" });
  });

  it("rejects empty, oversized, and unsupported files", () => {
    expect(validateFileSelection([imageFile("empty.png", "image/png", 0)], mediaPickerCapabilitiesFixture))
      .toEqual({ ok: false, error: "MEDIA_INVALID_INPUT" });
    const limited: MediaPickerCapabilities = { ...mediaPickerCapabilitiesFixture, maxInputBytes: 10 };
    expect(validateFileSelection([imageFile("large.png", "image/png", 11)], limited))
      .toEqual({ ok: false, error: "MEDIA_TOO_LARGE" });
    expect(validateFileSelection([imageFile("vector.svg", "image/svg+xml")], mediaPickerCapabilitiesFixture))
      .toEqual({ ok: false, error: "MEDIA_UNSUPPORTED_FORMAT" });
  });

  it("rejects folders, URLs, and HTML drag payloads", () => {
    const file = imageFile();
    expect(filesFromDrop({
      items: [dropItem(file, "file", { isFile: false, isDirectory: true })],
      files: [file],
    })).toBeNull();
    expect(filesFromDrop({ items: [dropItem(null, "string")], files: [] })).toBeNull();
    expect(filesFromDrop({ items: [dropItem(null, "text/html")], files: [] })).toBeNull();
  });

  it("reads local files and preserves a multiple-file payload for validation", () => {
    const first = imageFile("one.png");
    const second = imageFile("two.png");
    expect(filesFromDrop({
      items: [dropItem(first), dropItem(second)],
      files: [first, second],
    })).toEqual([first, second]);
  });

  it("maps file and server failures to injected texts", () => {
    expect(mediaPickerErrorMessage("MEDIA_MULTIPLE_FILES", mediaPickerTextsFixture))
      .toBe(mediaPickerTextsFixture.multipleFiles);
    expect(mediaPickerErrorMessage("MEDIA_PIXELS_EXCEEDED", mediaPickerTextsFixture))
      .toBe(mediaPickerTextsFixture.tooLarge);
    expect(mediaPickerErrorMessage("MEDIA_DECODE_FAILED", mediaPickerTextsFixture))
      .toBe(mediaPickerTextsFixture.unsupportedFormat);
  });
});

describe("MediaPickerDialog", () => {
  it("renders the accessible dialog and upload tab from injected fixtures", () => {
    const onClose = vi.fn(mediaPickerCallbacksFixture.onClose);
    const onUpload = vi.fn(mediaPickerCallbacksFixture.onUpload);
    const onAssociate = vi.fn(mediaPickerCallbacksFixture.onAssociate);
    const onLoadLibrary = vi.fn(mediaPickerCallbacksFixture.onLoadLibrary);
    const markup = renderToStaticMarkup(createElement(MediaPickerDialog, {
      texts: mediaPickerTextsFixture,
      capabilities: mediaPickerCapabilitiesFixture,
      onClose,
      onUpload,
      onAssociate,
      onLoadLibrary,
      ...mediaPickerFormattersFixture,
    }));
    expect(markup).toContain("role=\"dialog\"");
    expect(markup).toContain("aria-modal=\"true\"");
    expect(markup).toContain("role=\"tablist\"");
    expect(markup).toContain("role=\"tabpanel\"");
    expect(markup).toContain(mediaPickerTextsFixture.addTitle);
    expect(markup).toContain(mediaPickerTextsFixture.uploadTab);
    expect(markup).toContain(mediaPickerTextsFixture.libraryTab);
    expect(markup).toContain(mediaPickerTextsFixture.dropTitle);
    expect(markup).toContain(mediaPickerTextsFixture.dropDescription);
    expect(markup).toContain(mediaPickerTextsFixture.noSelection);
    expect(markup).toContain(mediaPickerTextsFixture.select);
    expect(markup).toContain(mediaPickerTextsFixture.cancelSelection);
    expect(markup).toContain("data-picker-confirm");
    expect(markup).toContain("accept=\"image/png,image/jpeg,image/webp,image/gif\"");
    expect(onClose).not.toHaveBeenCalled();
    expect(onUpload).not.toHaveBeenCalled();
    expect(onAssociate).not.toHaveBeenCalled();
    expect(onLoadLibrary).not.toHaveBeenCalled();
  });

  it("uses the replace title when an image is already linked", () => {
    const markup = renderToStaticMarkup(createElement(MediaPickerDialog, {
      texts: mediaPickerTextsFixture,
      capabilities: mediaPickerCapabilitiesFixture,
      currentAssetId: "image-1",
      ...mediaPickerCallbacksFixture,
      ...mediaPickerFormattersFixture,
    }));
    expect(markup).toContain(mediaPickerTextsFixture.replaceTitle);
  });

  it("allows read-only browsing while disabling file mutation", () => {
    const markup = renderToStaticMarkup(createElement(MediaPickerDialog, {
      texts: mediaPickerTextsFixture,
      capabilities: mediaPickerCapabilitiesFixture,
      readOnly: true,
      ...mediaPickerCallbacksFixture,
      ...mediaPickerFormattersFixture,
    }));
    expect(markup).toContain(mediaPickerTextsFixture.readOnlyNote);
    expect(markup).toMatch(/data-upload-image="true" disabled=""/);
    expect(markup).toMatch(/data-picker-tab="library"/);
    expect(markup).toContain(mediaPickerTextsFixture.libraryTab);
  });
});

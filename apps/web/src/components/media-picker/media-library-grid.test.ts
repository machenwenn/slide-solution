import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { MediaLibraryGrid } from "./media-library-grid";
import {
  mediaPickerFormattersFixture,
  mediaPickerImagesFixture,
  mediaPickerTextsFixture,
} from "./testing/fixtures";

describe("MediaLibraryGrid", () => {
  it("renders responsive lazy thumbnails, accessible labels, GIF and current markers", () => {
    const onSelect = vi.fn();
    const markup = renderToStaticMarkup(createElement(MediaLibraryGrid, {
      images: mediaPickerImagesFixture,
      texts: mediaPickerTextsFixture,
      currentAssetId: "image-1",
      selectedAssetId: null,
      disabled: false,
      onSelect,
      ...mediaPickerFormattersFixture,
    }));
    expect(markup).toContain("data-library-grid");
    expect(markup).toContain("grid-cols-2");
    expect(markup).toContain("sm:grid-cols-3");
    expect(markup).toContain("md:grid-cols-4");
    expect(markup).toContain("xl:grid-cols-6");
    expect(markup).toContain("loading=\"lazy\"");
    expect(markup).toContain("decoding=\"async\"");
    expect(markup).toContain(mediaPickerTextsFixture.gifBadge);
    expect(markup).toContain(mediaPickerTextsFixture.currentImage);
    expect(markup).toContain("aria-current=\"true\"");
    expect(markup).toContain("thumbnail=320&amp;retry=0");
    expect(markup).not.toContain("title=\"image-1\"");
    expect(onSelect).not.toHaveBeenCalled();
    for (const image of mediaPickerImagesFixture) {
      expect(markup).toContain(mediaPickerFormattersFixture.getImageLabel(image));
    }
  });

  it("marks the selected candidate with aria-pressed", () => {
    const markup = renderToStaticMarkup(createElement(MediaLibraryGrid, {
      images: mediaPickerImagesFixture,
      texts: mediaPickerTextsFixture,
      currentAssetId: null,
      selectedAssetId: "image-2",
      disabled: false,
      onSelect: vi.fn(),
      ...mediaPickerFormattersFixture,
    }));
    expect(markup).toContain("aria-pressed=\"true\"");
  });

  it("disables selection while an association is running", () => {
    const markup = renderToStaticMarkup(createElement(MediaLibraryGrid, {
      images: mediaPickerImagesFixture.slice(0, 1),
      texts: mediaPickerTextsFixture,
      currentAssetId: null,
      selectedAssetId: null,
      disabled: true,
      onSelect: vi.fn(),
      ...mediaPickerFormattersFixture,
    }));
    expect(markup).toContain("disabled=\"\"");
  });
});

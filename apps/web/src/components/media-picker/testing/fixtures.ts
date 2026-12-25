import type {
  MediaPickerCallbacks,
  MediaPickerCapabilities,
  MediaPickerImage,
  MediaPickerTexts,
} from "../types";

export const mediaPickerTextsFixture: MediaPickerTexts = {
  dialogTitle: "Choose an image",
  uploadTab: "Upload",
  libraryTab: "My images",
  close: "Close",
  dropTitle: "Upload an image or drop images",
  dropDescription: "PNG, JPEG, WebP or GIF · 10 MB maximum per image",
  importing: "Import in progress…",
  associating: "Adding image…",
  cancel: "Cancel",
  retry: "Retry",
  uploadError: "The image could not be imported",
  multipleFiles: "Drop one image at a time",
  invalidFile: "Choose one local image file",
  unsupportedFormat: "This image format is not supported",
  tooLarge: "This image exceeds the size limit",
  emptyLibrary: "You have not imported an image yet",
  emptyLibraryAction: "Upload an image",
};

export const mediaPickerCapabilitiesFixture: MediaPickerCapabilities = {
  acceptedMimeTypes: ["image/png", "image/jpeg", "image/webp", "image/gif"],
  acceptedExtensions: [".png", ".jpg", ".jpeg", ".webp", ".gif"],
  maxInputBytes: 10 * 1024 * 1024,
};

export const mediaPickerImageFixture: MediaPickerImage = {
  assetId: "image-1",
  mime: "image/png",
  width: 1200,
  height: 800,
  createdAt: "2026-12-25T13:15:00.000Z",
};

export const mediaPickerImagesFixture: MediaPickerImage[] = [
  mediaPickerImageFixture,
  {
    assetId: "image-2",
    mime: "image/jpeg",
    width: 800,
    height: 1200,
    createdAt: "2026-12-24T13:15:00.000Z",
  },
];

export const mediaPickerCallbacksFixture: MediaPickerCallbacks = {
  onClose: () => undefined,
  onUpload: () => Promise.resolve(mediaPickerImageFixture),
  onAssociate: () => Promise.resolve(),
};

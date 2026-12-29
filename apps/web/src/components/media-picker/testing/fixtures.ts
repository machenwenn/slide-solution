import type {
  MediaPickerCallbacks,
  MediaPickerCapabilities,
  MediaPickerFormatters,
  MediaPickerImage,
  MediaPickerTexts,
} from "../types";

export const mediaPickerTextsFixture: MediaPickerTexts = {
  dialogTitle: "Choose an image",
  addTitle: "Add an image",
  replaceTitle: "Replace image",
  uploadTab: "Upload",
  libraryTab: "My images",
  close: "Close",
  dropTitle: "Upload an image or drop images",
  dropDescription: "PNG, JPEG, WebP or GIF · 10 MB maximum per image",
  importing: "Import in progress…",
  associating: "Adding image…",
  validating: "Validating image…",
  cancel: "Cancel",
  retry: "Retry",
  select: "Select",
  cancelSelection: "Cancel",
  stopUpload: "Stop upload",
  noSelection: "No image selected",
  localFile: "Local file",
  libraryImage: "Library image",
  selectionSummary: "{kind} · {width} × {height}",
  selectionAnnounce: "Selected: {label}",
  uploadError: "The image could not be imported",
  quota: "The media storage quota has been reached",
  rateLimited: "Too many requests. Please wait before retrying",
  importInProgress: "This import is already running",
  unauthorized: "You do not have access to this image",
  multipleFiles: "Drop one image at a time",
  invalidFile: "Choose one local image file",
  unsupportedFormat: "This image format is not supported",
  tooLarge: "This image exceeds the size limit",
  tooManyFrames: "This GIF exceeds the 200-frame limit",
  emptyLibrary: "You have not imported an image yet",
  emptyLibraryAction: "Upload an image",
  loadingLibrary: "Loading images…",
  libraryError: "Your images could not be loaded",
  showMore: "Show more",
  endOfLibrary: "No more images",
  currentImage: "Current image",
  gifBadge: "GIF",
  imageUnavailable: "Thumbnail unavailable",
  retryImage: "Retry thumbnail",
  readOnlyNote: "Reading is available, but editing is disabled",
};

export const mediaPickerCapabilitiesFixture: MediaPickerCapabilities = {
  acceptedMimeTypes: ["image/png", "image/jpeg", "image/webp", "image/gif"],
  acceptedExtensions: [".png", ".jpg", ".jpeg", ".webp", ".gif"],
  maxInputBytes: 10 * 1024 * 1024,
  maxAnimationFrames: 200,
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
  {
    assetId: "image-3",
    mime: "image/gif",
    width: 640,
    height: 480,
    createdAt: "2026-12-23T13:15:00.000Z",
  },
];

export const mediaPickerFormattersFixture: MediaPickerFormatters = {
  getImageLabel: (image) =>
    `Image from ${image.createdAt}, ${image.width} × ${image.height}, ${image.mime}`,
  getThumbnailUrl: (image, attempt) =>
    `/api/media/${encodeURIComponent(image.assetId)}?thumbnail=320&retry=${attempt}`,
};

export const mediaPickerCallbacksFixture: MediaPickerCallbacks = {
  onClose: () => undefined,
  onUpload: () => Promise.resolve(mediaPickerImageFixture),
  onAssociate: () => Promise.resolve(),
  onLoadLibrary: (cursor) => Promise.resolve(cursor === null
    ? { items: mediaPickerImagesFixture.slice(0, 2), nextCursor: "page-2" }
    : { items: mediaPickerImagesFixture.slice(2), nextCursor: null }),
  trackOperation: <T,>(promise: Promise<T>) => promise,
};

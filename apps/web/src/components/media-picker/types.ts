export type MediaPickerTab = "upload" | "library";

export interface MediaPickerImage {
  readonly assetId: string;
  readonly mime: string;
  readonly width: number;
  readonly height: number;
  readonly createdAt: string;
}

export interface MediaLibraryPage {
  readonly items: MediaPickerImage[];
  readonly nextCursor: string | null;
}

export interface MediaPickerCapabilities {
  readonly acceptedMimeTypes: readonly string[];
  readonly acceptedExtensions: readonly string[];
  readonly maxInputBytes: number;
}

export interface MediaPickerTexts {
  readonly dialogTitle: string;
  readonly uploadTab: string;
  readonly libraryTab: string;
  readonly close: string;
  readonly dropTitle: string;
  readonly dropDescription: string;
  readonly importing: string;
  readonly associating: string;
  readonly cancel: string;
  readonly retry: string;
  readonly uploadError: string;
  readonly multipleFiles: string;
  readonly invalidFile: string;
  readonly unsupportedFormat: string;
  readonly tooLarge: string;
  readonly emptyLibrary: string;
  readonly emptyLibraryAction: string;
  readonly loadingLibrary: string;
  readonly libraryError: string;
  readonly showMore: string;
  readonly endOfLibrary: string;
  readonly currentImage: string;
  readonly gifBadge: string;
  readonly imageUnavailable: string;
  readonly retryImage: string;
}

export interface MediaPickerUpload {
  readonly file: File;
  readonly operationKey: string;
  readonly signal: AbortSignal;
}

export interface MediaPickerCallbacks {
  readonly onClose: () => void;
  readonly onUpload: (request: MediaPickerUpload) => Promise<MediaPickerImage>;
  readonly onAssociate: (image: MediaPickerImage) => Promise<void>;
  readonly onLoadLibrary: (cursor: string | null, signal: AbortSignal) => Promise<MediaLibraryPage>;
}

export interface MediaPickerFormatters {
  readonly getImageLabel: (image: MediaPickerImage) => string;
  readonly getThumbnailUrl: (image: MediaPickerImage, attempt: number) => string;
}

export interface MediaPickerDialogProps extends MediaPickerCallbacks, MediaPickerFormatters {
  readonly texts: MediaPickerTexts;
  readonly capabilities: MediaPickerCapabilities;
  readonly currentAssetId?: string | null;
}

export type MediaPickerTab = "upload" | "library";

export interface MediaPickerDescriptor {
  readonly assetId: string;
  readonly mime: string;
  readonly width: number;
  readonly height: number;
}

export interface MediaPickerImage extends MediaPickerDescriptor {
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
  readonly maxAnimationFrames: number;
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
  readonly quota: string;
  readonly rateLimited: string;
  readonly importInProgress: string;
  readonly unauthorized: string;
  readonly multipleFiles: string;
  readonly invalidFile: string;
  readonly unsupportedFormat: string;
  readonly tooLarge: string;
  readonly tooManyFrames: string;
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
  readonly readOnlyNote: string;
}

export interface MediaPickerUpload {
  readonly file: File;
  readonly operationKey: string;
  readonly signal: AbortSignal;
}

export interface MediaPickerCallbacks {
  readonly onClose: () => void;
  readonly onUpload: (request: MediaPickerUpload) => Promise<MediaPickerDescriptor>;
  readonly onAssociate: (image: MediaPickerDescriptor) => Promise<void>;
  readonly onLoadLibrary: (cursor: string | null, signal: AbortSignal) => Promise<MediaLibraryPage>;
  readonly trackOperation?: <T>(promise: Promise<T>) => Promise<T | null>;
}

export interface MediaPickerFormatters {
  readonly getImageLabel: (image: MediaPickerImage) => string;
  readonly getThumbnailUrl: (image: MediaPickerImage, attempt: number) => string;
}

export interface MediaPickerDialogProps extends MediaPickerCallbacks, MediaPickerFormatters {
  readonly texts: MediaPickerTexts;
  readonly capabilities: MediaPickerCapabilities;
  readonly currentAssetId?: string | null;
  readonly readOnly?: boolean;
}

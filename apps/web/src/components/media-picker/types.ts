export type MediaPickerTab = "upload" | "library";

export interface MediaPickerImage {
  readonly assetId: string;
  readonly mime: string;
  readonly width: number;
  readonly height: number;
  readonly createdAt: string;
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
}

export interface MediaPickerDialogProps extends MediaPickerCallbacks {
  readonly texts: MediaPickerTexts;
  readonly capabilities: MediaPickerCapabilities;
  readonly currentAssetId?: string | null;
}

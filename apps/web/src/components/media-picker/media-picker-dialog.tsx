"use client";

import React, {
  useEffect,
  useId,
  useRef,
  useState,
  type DragEvent as ReactDragEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
} from "react";
import { Button, IconButton } from "@slide-solution/ui";
import type {
  MediaPickerDialogProps,
  MediaPickerImage,
  MediaPickerTab,
} from "./types";
import {
  filesFromDrop,
  mediaPickerErrorMessage,
  nextTabIndex,
  validateFileSelection,
} from "./utils";

const tabs: readonly MediaPickerTab[] = ["upload", "library"];
type PickerPhase = "idle" | "uploading" | "associating" | "error";

function errorCode(error: unknown): string {
  return error instanceof Error && error.message ? error.message : "MEDIA_IMPORT_FAILED";
}

export function MediaPickerDialog({
  texts,
  capabilities,
  onClose,
  onUpload,
  onAssociate,
}: MediaPickerDialogProps) {
  const baseId = useId();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const tabRefs = useRef<Record<MediaPickerTab, HTMLButtonElement | null>>({
    upload: null,
    library: null,
  });
  const generation = useRef(0);
  const abort = useRef<AbortController | null>(null);
  const phaseRef = useRef<PickerPhase>("idle");
  const fileRef = useRef<{ readonly file: File; readonly operationKey: string } | null>(null);
  const pendingImage = useRef<MediaPickerImage | null>(null);
  const dragDepth = useRef(0);
  const [activeTab, setActiveTab] = useState<MediaPickerTab>("upload");
  const [phase, setPhase] = useState<PickerPhase>("idle");
  const [error, setError] = useState<string | null>(null);
  const [dragActive, setDragActive] = useState(false);
  const [canRetry, setCanRetry] = useState(false);

  const updatePhase = (next: PickerPhase) => {
    phaseRef.current = next;
    setPhase(next);
  };

  const closeDialog = () => {
    generation.current += 1;
    if (phaseRef.current === "uploading") abort.current?.abort();
    onClose();
  };

  useEffect(() => {
    const dialog = dialogRef.current;
    const previousFocus = document.activeElement;
    if (dialog && !dialog.open) dialog.showModal();
    tabRefs.current.upload?.focus();
    return () => {
      generation.current += 1;
      if (phaseRef.current === "uploading") abort.current?.abort();
      if (dialog?.open) dialog.close();
      if (previousFocus instanceof HTMLElement) previousFocus.focus();
    };
  }, []);

  const cancelUpload = () => {
    generation.current += 1;
    abort.current?.abort();
    abort.current = null;
    fileRef.current = null;
    pendingImage.current = null;
    setError(null);
    setCanRetry(false);
    setDragActive(false);
    dragDepth.current = 0;
    updatePhase("idle");
  };

  const associate = async (image: MediaPickerImage, currentGeneration: number) => {
    pendingImage.current = image;
    setCanRetry(true);
    setError(null);
    updatePhase("associating");
    try {
      await onAssociate(image);
      if (generation.current === currentGeneration) onClose();
    } catch (cause) {
      if (generation.current !== currentGeneration) return;
      setError(errorCode(cause));
      updatePhase("error");
    }
  };

  const startUpload = async (file: File, operationKey: string) => {
    if (phaseRef.current === "uploading" || phaseRef.current === "associating") return;
    const currentGeneration = ++generation.current;
    abort.current?.abort();
    const controller = new AbortController();
    abort.current = controller;
    fileRef.current = { file, operationKey };
    pendingImage.current = null;
    setCanRetry(true);
    setError(null);
    updatePhase("uploading");
    try {
      const image = await onUpload({ file, operationKey, signal: controller.signal });
      if (generation.current !== currentGeneration || controller.signal.aborted) return;
      await associate(image, currentGeneration);
    } catch (cause) {
      if (generation.current !== currentGeneration || controller.signal.aborted) return;
      setError(errorCode(cause));
      updatePhase("error");
    }
  };

  const selectFiles = (files: readonly File[]) => {
    if (phaseRef.current === "uploading" || phaseRef.current === "associating") return;
    const validation = validateFileSelection(files, capabilities);
    if (!validation.ok) {
      fileRef.current = null;
      pendingImage.current = null;
      setCanRetry(false);
      setError(validation.error);
      updatePhase("error");
      return;
    }
    void startUpload(validation.file, crypto.randomUUID());
  };

  const retry = () => {
    const image = pendingImage.current;
    if (image) {
      const currentGeneration = ++generation.current;
      void associate(image, currentGeneration);
      return;
    }
    const current = fileRef.current;
    if (current) void startUpload(current.file, current.operationKey);
  };

  const changeTab = (next: MediaPickerTab) => {
    if (next === activeTab) return;
    if (phaseRef.current === "uploading") cancelUpload();
    setActiveTab(next);
  };

  const tabKeyDown = (event: ReactKeyboardEvent<HTMLButtonElement>) => {
    const current = tabs.indexOf(activeTab);
    const nextIndex = nextTabIndex(event.key, current, tabs.length);
    if (nextIndex === null) return;
    event.preventDefault();
    const next = tabs[nextIndex];
    if (!next) return;
    changeTab(next);
    tabRefs.current[next]?.focus();
  };

  const dragHasFiles = (event: ReactDragEvent<HTMLElement>) =>
    Array.from(event.dataTransfer.types).includes("Files");

  const drop = (event: ReactDragEvent<HTMLButtonElement>) => {
    event.preventDefault();
    dragDepth.current = 0;
    setDragActive(false);
    const files = filesFromDrop(event.dataTransfer);
    if (!files) {
      fileRef.current = null;
      pendingImage.current = null;
      setCanRetry(false);
      setError("MEDIA_INVALID_INPUT");
      updatePhase("error");
      return;
    }
    selectFiles(files);
  };

  const backdropClick = (event: ReactMouseEvent<HTMLDialogElement>) => {
    if (event.target === event.currentTarget) closeDialog();
  };

  const busy = phase === "uploading" || phase === "associating";
  const titleId = `${baseId}-title`;
  const uploadTabId = `${baseId}-upload-tab`;
  const libraryTabId = `${baseId}-library-tab`;
  const uploadPanelId = `${baseId}-upload-panel`;
  const libraryPanelId = `${baseId}-library-panel`;
  const descriptionId = `${baseId}-description`;

  return (
    <dialog
      ref={dialogRef}
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      data-media-picker
      className="m-auto flex h-[min(620px,86dvh)] max-h-[94dvh] w-[min(1080px,94vw)] max-w-[96vw] flex-col overflow-hidden rounded-card bg-surface p-0 text-ink shadow-raised backdrop:bg-ink/40 max-sm:h-[94dvh] max-sm:w-[96vw]"
      onCancel={(event) => {
        event.preventDefault();
        closeDialog();
      }}
      onClick={backdropClick}
      onDragOver={(event) => {
        if (dragHasFiles(event)) event.preventDefault();
      }}
      onDrop={(event) => event.preventDefault()}
    >
      <h2 id={titleId} className="sr-only">{texts.dialogTitle}</h2>
      <div className="relative flex min-h-14 shrink-0 items-center justify-center border-b border-line px-14">
        <div role="tablist" aria-label={texts.dialogTitle} className="flex items-center gap-6">
          {tabs.map((tab) => {
            const selected = activeTab === tab;
            const id = tab === "upload" ? uploadTabId : libraryTabId;
            const panelId = tab === "upload" ? uploadPanelId : libraryPanelId;
            return (
              <button
                key={tab}
                ref={(element) => { tabRefs.current[tab] = element; }}
                id={id}
                type="button"
                role="tab"
                aria-selected={selected}
                aria-controls={panelId}
                tabIndex={selected ? 0 : -1}
                data-picker-tab={tab}
                className={`min-h-11 border-b-2 px-1 text-base font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary ${selected ? "border-primary text-primary" : "border-transparent text-ink-muted hover:text-ink"}`}
                onClick={() => changeTab(tab)}
                onKeyDown={tabKeyDown}
              >
                {tab === "upload" ? texts.uploadTab : texts.libraryTab}
              </button>
            );
          })}
        </div>
        <IconButton label={texts.close} className="absolute right-2 top-1.5" onClick={closeDialog}>
          <svg aria-hidden="true" viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2">
            <path d="M6 6l12 12M18 6L6 18" />
          </svg>
        </IconButton>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] sm:p-6">
        {activeTab === "upload" ? (
          <div
            id={uploadPanelId}
            role="tabpanel"
            aria-labelledby={uploadTabId}
            aria-busy={busy}
            className="flex min-h-full flex-col gap-4"
          >
            <input
              ref={inputRef}
              type="file"
              accept={capabilities.acceptedMimeTypes.join(",")}
              className="hidden"
              tabIndex={-1}
              aria-hidden="true"
              onChange={(event) => {
                const files = Array.from(event.target.files ?? []);
                event.target.value = "";
                if (files.length > 0) selectFiles(files);
              }}
            />
            <button
              type="button"
              data-upload-image
              disabled={busy}
              aria-describedby={descriptionId}
              className={`flex min-h-64 flex-1 flex-col items-center justify-center gap-4 rounded-card border-2 border-dashed p-6 text-center transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:opacity-60 ${dragActive ? "border-primary bg-primary-soft" : "border-line-strong bg-surface-muted/40 hover:bg-primary-soft/50"}`}
              onClick={() => inputRef.current?.click()}
              onDragEnter={(event) => {
                if (!dragHasFiles(event)) return;
                event.preventDefault();
                dragDepth.current += 1;
                setDragActive(true);
              }}
              onDragOver={(event) => {
                if (!dragHasFiles(event)) return;
                event.preventDefault();
                event.dataTransfer.dropEffect = "copy";
              }}
              onDragLeave={(event) => {
                event.preventDefault();
                dragDepth.current = Math.max(0, dragDepth.current - 1);
                if (dragDepth.current === 0) setDragActive(false);
              }}
              onDrop={drop}
            >
              <svg aria-hidden="true" viewBox="0 0 24 24" className="h-10 w-10 text-ink-muted" fill="none" stroke="currentColor" strokeWidth="1.5">
                <path d="M12 16V4m0 0L7 9m5-5 5 5M5 14v5h14v-5" />
              </svg>
              <span className="text-lg font-semibold text-primary underline underline-offset-4">
                {texts.dropTitle}
              </span>
              <span id={descriptionId} className="text-sm text-ink-muted">
                {texts.dropDescription}
              </span>
            </button>

            {busy && (
              <div role="status" className="flex flex-wrap items-center justify-between gap-3 text-sm text-ink-muted">
                <span>{phase === "uploading" ? texts.importing : texts.associating}</span>
                {phase === "uploading" && (
                  <Button type="button" variant="outline" size="sm" onClick={cancelUpload}>
                    {texts.cancel}
                  </Button>
                )}
              </div>
            )}
            {phase === "error" && error && (
              <div role="alert" className="flex flex-wrap items-center justify-between gap-3 text-sm text-danger">
                <p>{mediaPickerErrorMessage(error, texts)}</p>
                {canRetry && (
                  <Button type="button" variant="outline" size="sm" onClick={retry}>
                    {texts.retry}
                  </Button>
                )}
              </div>
            )}
          </div>
        ) : (
          <div
            id={libraryPanelId}
            role="tabpanel"
            aria-labelledby={libraryTabId}
            className="flex min-h-full flex-col items-center justify-center gap-4 text-center"
          >
            <p className="text-ink-muted">{texts.emptyLibrary}</p>
            <Button type="button" variant="outline" onClick={() => changeTab("upload")}>
              {texts.emptyLibraryAction}
            </Button>
          </div>
        )}
      </div>
    </dialog>
  );
}

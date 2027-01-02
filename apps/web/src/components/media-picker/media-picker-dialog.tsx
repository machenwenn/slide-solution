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
import { rememberGraphicMediaDescriptors } from "../content-graphic/media-resolver";
import { mergeLibraryPages } from "./library-api";
import { MediaLibraryGrid } from "./media-library-grid";
import type {
  MediaPickerCandidate,
  MediaPickerDescriptor,
  MediaPickerDialogProps,
  MediaPickerImage,
  MediaPickerPhase,
  MediaPickerTab,
} from "./types";
import {
  filesFromDrop,
  mediaPickerErrorMessage,
  nextTabIndex,
  validateFileSelection,
} from "./utils";

const tabs: readonly MediaPickerTab[] = ["upload", "library"];
type LibraryStatus = "idle" | "loading" | "ready" | "loadingMore" | "error";

function errorCode(error: unknown): string {
  return error instanceof Error && error.message ? error.message : "MEDIA_IMPORT_FAILED";
}

function candidateDescriptor(
  candidate: MediaPickerCandidate,
): MediaPickerDescriptor | null {
  if (candidate.kind === "library") return candidate.image;
  if (candidate.kind === "uploaded") return candidate.image;
  return null;
}

export function MediaPickerDialog({
  texts,
  capabilities,
  currentAssetId = null,
  onClose,
  onUpload,
  onAssociate,
  onLoadLibrary,
  getImageLabel,
  getThumbnailUrl,
  readOnly = false,
  trackOperation,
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
  const phaseRef = useRef<MediaPickerPhase>("choosing");
  const dragDepth = useRef(0);
  const libraryGeneration = useRef(0);
  const libraryAbort = useRef<AbortController | null>(null);
  const libraryStatusRef = useRef<LibraryStatus>("idle");
  const [activeTab, setActiveTab] = useState<MediaPickerTab>("upload");
  const [phase, setPhase] = useState<MediaPickerPhase>("choosing");
  const [candidate, setCandidate] = useState<MediaPickerCandidate>({ kind: "none" });
  const candidateRef = useRef<MediaPickerCandidate>({ kind: "none" });
  const [error, setError] = useState<string | null>(null);
  const [errorSource, setErrorSource] = useState<MediaPickerTab>("upload");
  const [dragActive, setDragActive] = useState(false);
  const [libraryStatus, setLibraryStatus] = useState<LibraryStatus>("idle");
  const [libraryItems, setLibraryItems] = useState<MediaPickerImage[]>([]);
  const [libraryCursor, setLibraryCursor] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState("");

  const track = <T,>(operation: Promise<T>): Promise<T | null> =>
    trackOperation ? trackOperation(operation) : operation;

  const updatePhase = (next: MediaPickerPhase) => {
    phaseRef.current = next;
    setPhase(next);
  };

  const updateLibraryStatus = (next: LibraryStatus) => {
    libraryStatusRef.current = next;
    setLibraryStatus(next);
  };

  const updateCandidate = (next: MediaPickerCandidate) => {
    // Revoke the previous local preview URL when it is replaced or cleared.
    const previous = candidateRef.current;
    if (previous.kind === "local" && previous !== next) {
      URL.revokeObjectURL(previous.previewUrl);
    }
    candidateRef.current = next;
    setCandidate(next);
  };

  const busy = phase === "validating" || phase === "uploading" || phase === "applying";

  const closeDialog = () => {
    generation.current += 1;
    libraryGeneration.current += 1;
    abort.current?.abort();
    libraryAbort.current?.abort();
    const current = candidateRef.current;
    if (current.kind === "local") URL.revokeObjectURL(current.previewUrl);
    candidateRef.current = { kind: "none" };
    onClose();
  };

  useEffect(() => {
    const dialog = dialogRef.current;
    const previousFocus = document.activeElement;
    if (dialog && !dialog.open) dialog.showModal();
    tabRefs.current.upload?.focus();
    return () => {
      generation.current += 1;
      libraryGeneration.current += 1;
      abort.current?.abort();
      libraryAbort.current?.abort();
      const current = candidateRef.current;
      if (current.kind === "local") URL.revokeObjectURL(current.previewUrl);
      if (dialog?.open) dialog.close();
      if (previousFocus instanceof HTMLElement) previousFocus.focus();
    };
  }, []);

  const stopUpload = () => {
    generation.current += 1;
    abort.current?.abort();
    abort.current = null;
    setError(null);
    setDragActive(false);
    dragDepth.current = 0;
    updatePhase("choosing");
  };

  const invalidateLibrary = () => {
    libraryGeneration.current += 1;
    libraryAbort.current?.abort();
    libraryAbort.current = null;
    setLibraryItems([]);
    setLibraryCursor(null);
    updateLibraryStatus("idle");
  };

  // Apply the confirmed candidate: upload first when the candidate is a local
  // file, then associate the resulting descriptor. Exactly one import and one
  // association per confirmation.
  const confirm = async () => {
    if (readOnly || busy) return;
    const current = candidateRef.current;
    if (current.kind === "none") return;

    // Selecting the already-linked image closes without any mutation.
    const descriptor = candidateDescriptor(current);
    if (descriptor && descriptor.assetId === currentAssetId) {
      closeDialog();
      return;
    }

    const currentGeneration = ++generation.current;
    abort.current?.abort();
    const controller = new AbortController();
    abort.current = controller;
    setError(null);

    const operation = (async () => {
      try {
        let finalDescriptor: MediaPickerDescriptor;
        if (current.kind === "local") {
          updatePhase("uploading");
          const uploaded = await onUpload({
            file: current.file,
            operationKey: current.operationKey,
            signal: controller.signal,
          });
          if (generation.current !== currentGeneration || controller.signal.aborted) return;
          finalDescriptor = uploaded;
          // Keep the uploaded descriptor so a retry after an association
          // failure does not re-import the same file.
          updateCandidate({ kind: "uploaded", image: uploaded, operationKey: current.operationKey });
          invalidateLibrary();
        } else if (current.kind === "uploaded") {
          finalDescriptor = current.image;
        } else {
          finalDescriptor = current.image;
        }

        updatePhase("applying");
        await onAssociate(finalDescriptor);
        if (generation.current === currentGeneration) closeDialog();
      } catch (cause) {
        if (generation.current !== currentGeneration || controller.signal.aborted) return;
        setError(errorCode(cause));
        setErrorSource(current.kind === "library" ? "library" : "upload");
        updatePhase("error");
      }
    })();
    await track(operation);
  };

  const loadFirstLibrary = async () => {
    const status = libraryStatusRef.current;
    if (status === "loading" || status === "loadingMore" || status === "ready") return;
    const currentGeneration = ++libraryGeneration.current;
    libraryAbort.current?.abort();
    const controller = new AbortController();
    libraryAbort.current = controller;
    updateLibraryStatus("loading");
    try {
      const page = await onLoadLibrary(null, controller.signal);
      if (libraryGeneration.current !== currentGeneration || controller.signal.aborted) return;
      // Pre-populate the descriptor cache so rendering these assets later
      // skips the HEAD probe.
      rememberGraphicMediaDescriptors(page.items);
      setLibraryItems(mergeLibraryPages([], page.items));
      setLibraryCursor(page.nextCursor);
      updateLibraryStatus("ready");
    } catch {
      if (libraryGeneration.current !== currentGeneration || controller.signal.aborted) return;
      updateLibraryStatus("error");
    }
  };

  const loadMoreLibrary = async () => {
    const status = libraryStatusRef.current;
    if ((status !== "ready" && status !== "error") || libraryCursor === null) return;
    const currentGeneration = ++libraryGeneration.current;
    libraryAbort.current?.abort();
    const controller = new AbortController();
    libraryAbort.current = controller;
    const requestedCursor = libraryCursor;
    updateLibraryStatus("loadingMore");
    try {
      const page = await onLoadLibrary(requestedCursor, controller.signal);
      if (libraryGeneration.current !== currentGeneration || controller.signal.aborted) return;
      rememberGraphicMediaDescriptors(page.items);
      setLibraryItems((currentItems) => mergeLibraryPages(currentItems, page.items));
      setLibraryCursor(page.nextCursor);
      updateLibraryStatus("ready");
    } catch {
      if (libraryGeneration.current !== currentGeneration || controller.signal.aborted) return;
      updateLibraryStatus("error");
    }
  };

  // A local file choice only stages a candidate with a temporary blob preview.
  // No network request and no document mutation happen before confirmation.
  const selectFiles = (files: readonly File[]) => {
    if (readOnly || busy) return;
    const validation = validateFileSelection(files, capabilities);
    if (!validation.ok) {
      setError(validation.error);
      setErrorSource("upload");
      updatePhase("error");
      return;
    }
    const file = validation.file;
    // Revoke any previous local preview before staging the new candidate.
    const previous = candidateRef.current;
    if (previous.kind === "local") URL.revokeObjectURL(previous.previewUrl);
    const next: MediaPickerCandidate = {
      kind: "local",
      file,
      previewUrl: URL.createObjectURL(file),
      operationKey: crypto.randomUUID(),
    };
    updateCandidate(next);
    setError(null);
    updatePhase("choosing");
    setAnnouncement(texts.selectionAnnounce.replace("{label}", file.name));
  };

  const retry = () => {
    if (readOnly) return;
    setError(null);
    updatePhase("choosing");
  };

  // Clicking a library thumbnail only marks the candidate. A second click on
  // the same thumbnail keeps it. Nothing is associated before confirmation.
  const selectLibraryImage = (image: MediaPickerImage) => {
    if (readOnly || busy) return;
    updateCandidate({ kind: "library", image });
    setError(null);
    updatePhase("choosing");
    setAnnouncement(texts.selectionAnnounce.replace("{label}", getImageLabel(image)));
  };

  const changeTab = (next: MediaPickerTab) => {
    if (next === activeTab) return;
    // The candidate is preserved across tab changes; only an in-flight
    // upload would be interrupted, and uploads only start on confirmation.
    setActiveTab(next);
    if (next === "library" && libraryStatusRef.current === "idle") void loadFirstLibrary();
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
      setError("MEDIA_INVALID_INPUT");
      setErrorSource("upload");
      updatePhase("error");
      return;
    }
    selectFiles(files);
  };

  const backdropClick = (event: ReactMouseEvent<HTMLDialogElement>) => {
    if (event.target === event.currentTarget && !busy) closeDialog();
  };

  const trapFocus = (event: ReactKeyboardEvent<HTMLDialogElement>) => {
    if (event.key !== "Tab" || event.defaultPrevented) return;
    const dialog = dialogRef.current;
    if (!dialog) return;
    const focusable = Array.from(dialog.querySelectorAll<HTMLElement>(
      "button:not(:disabled), [href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex='-1'])",
    )).filter((element) => element.tabIndex >= 0 && element.getClientRects().length > 0);
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (!first || !last) return;
    const active = document.activeElement;
    if (event.shiftKey && (active === first || !dialog.contains(active))) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && (active === last || !dialog.contains(active))) {
      event.preventDefault();
      first.focus();
    }
  };

  const titleId = `${baseId}-title`;
  const uploadTabId = `${baseId}-upload-tab`;
  const libraryTabId = `${baseId}-library-tab`;
  const uploadPanelId = `${baseId}-upload-panel`;
  const libraryPanelId = `${baseId}-library-panel`;
  const descriptionId = `${baseId}-description`;
  const footerSummaryId = `${baseId}-footer-summary`;

  const dialogTitle = currentAssetId ? texts.replaceTitle : texts.addTitle;
  const selectedDescriptor = candidateDescriptor(candidate);
  const selectedKindLabel = candidate.kind === "local"
    ? texts.localFile
    : candidate.kind === "library" || candidate.kind === "uploaded"
      ? texts.libraryImage
      : null;
  const canConfirm = candidate.kind !== "none" && !readOnly && !busy;
  const selectedPreviewUrl = candidate.kind === "local"
    ? candidate.previewUrl
    : selectedDescriptor
      ? getThumbnailUrl({ ...selectedDescriptor, createdAt: "" }, 0)
      : null;

  const footerSummary = candidate.kind === "none"
    ? texts.noSelection
    : candidate.kind === "local"
      ? texts.selectionSummary
          .replace("{kind}", texts.localFile)
          .replace("{width}", "?")
          .replace("{height}", "?")
      : texts.selectionSummary
          .replace("{kind}", selectedKindLabel ?? "")
          .replace("{width}", String(selectedDescriptor?.width ?? "?"))
          .replace("{height}", String(selectedDescriptor?.height ?? "?"));

  return (
    <dialog
      ref={dialogRef}
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      data-media-picker
      className="m-auto flex h-[min(720px,88dvh)] max-h-[94dvh] w-[min(960px,94vw)] max-w-[96vw] flex-col overflow-hidden rounded-xl border border-line bg-surface p-0 text-ink shadow-raised backdrop:bg-scrim/40 max-sm:h-[94dvh] max-sm:w-[96vw]"
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) closeDialog();
      }}
      onClick={backdropClick}
      onKeyDown={trapFocus}
      onDragOver={(event) => {
        if (dragHasFiles(event)) event.preventDefault();
      }}
      onDrop={(event) => event.preventDefault()}
    >
      <h2 id={titleId} className="sr-only">{dialogTitle}</h2>
      <div className="relative flex min-h-14 shrink-0 items-center justify-center border-b border-line px-12">
        <div role="tablist" aria-label={dialogTitle} className="flex items-center gap-3">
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
        <IconButton label={texts.close} className="absolute right-2 top-2" onClick={closeDialog}>
          <svg aria-hidden="true" viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2">
            <path d="M6 6l12 12M18 6L6 18" />
          </svg>
        </IconButton>
      </div>

      <div className="min-h-0 flex-1 overflow-hidden px-6 pt-6 pb-[max(1.25rem,env(safe-area-inset-bottom))]">
        <div
          id={uploadPanelId}
          role="tabpanel"
          aria-labelledby={uploadTabId}
          aria-busy={busy}
          hidden={activeTab !== "upload"}
          className={activeTab === "upload" ? "flex h-full min-h-0 flex-col gap-4 overflow-y-auto" : "hidden"}
        >
          {readOnly && <p role="note" className="text-sm text-ink-muted">{texts.readOnlyNote}</p>}
          <input
            ref={inputRef}
            type="file"
            data-image-file-input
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
            disabled={busy || readOnly}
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

          {candidate.kind === "local" && activeTab === "upload" && (
            <div className="flex items-center gap-4 rounded-card border border-line bg-surface-muted/40 p-4">
              <img
                src={candidate.previewUrl}
                alt=""
                className="h-20 w-20 shrink-0 rounded-control border border-line object-contain"
              />
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium text-ink">{candidate.file.name}</p>
                <p className="text-xs text-ink-muted">{texts.localFile}</p>
              </div>
            </div>
          )}

          {busy && (
            <div role="status" className="flex flex-wrap items-center justify-between gap-3 text-sm text-ink-muted">
              <span>
                {phase === "validating"
                  ? texts.validating
                  : phase === "uploading"
                    ? texts.importing
                    : texts.associating}
              </span>
            </div>
          )}
          {phase === "error" && error && errorSource === "upload" && (
            <div role="alert" className="flex flex-wrap items-center justify-between gap-3 text-sm text-danger">
              <p>{mediaPickerErrorMessage(error, texts)}</p>
              <Button type="button" variant="outline" size="md" onClick={retry}>
                {texts.retry}
              </Button>
            </div>
          )}
        </div>

        <div
          id={libraryPanelId}
          role="tabpanel"
          aria-labelledby={libraryTabId}
          aria-busy={libraryStatus === "loading" || libraryStatus === "loadingMore"}
          hidden={activeTab !== "library"}
          className={activeTab === "library" ? "flex h-full min-h-0 flex-col gap-4 overflow-y-auto pr-1" : "hidden"}
        >
          {(libraryStatus === "idle" || libraryStatus === "loading") && (
            <div role="status" className="flex min-h-full items-center justify-center gap-2 text-ink-muted">
              <span aria-hidden="true" className="h-4 w-4 animate-spin rounded-full border-2 border-current border-t-transparent" />
              <span>{texts.loadingLibrary}</span>
            </div>
          )}
          {libraryStatus === "error" && libraryItems.length === 0 && (
            <div role="alert" className="flex min-h-full flex-col items-center justify-center gap-4 text-center">
              <p className="text-danger">{texts.libraryError}</p>
              <Button type="button" variant="outline" onClick={() => void loadFirstLibrary()}>
                {texts.retry}
              </Button>
            </div>
          )}
          {(libraryStatus === "ready" || libraryStatus === "loadingMore") && libraryItems.length === 0 && (
            <div className="flex min-h-full flex-col items-center justify-center gap-4 text-center">
              <p className="text-ink-muted">{texts.emptyLibrary}</p>
              <Button type="button" variant="outline" onClick={() => changeTab("upload")}>
                {texts.emptyLibraryAction}
              </Button>
            </div>
          )}
          {(libraryStatus === "ready" || libraryStatus === "loadingMore" || libraryStatus === "error") && libraryItems.length > 0 && (
            <>
              <MediaLibraryGrid
                images={libraryItems}
                texts={texts}
                currentAssetId={currentAssetId}
                selectedAssetId={selectedDescriptor?.assetId ?? null}
                getImageLabel={getImageLabel}
                getThumbnailUrl={getThumbnailUrl}
                onSelect={selectLibraryImage}
                disabled={busy || readOnly}
              />
              {libraryStatus === "error" && (
                <div role="alert" className="flex flex-wrap items-center justify-between gap-3 text-sm text-danger">
                  <p>{texts.libraryError}</p>
                  <Button type="button" variant="outline" size="md" onClick={() => void loadMoreLibrary()}>
                    {texts.retry}
                  </Button>
                </div>
              )}
              {phase === "error" && error && errorSource === "library" && (
                <div role="alert" className="flex flex-wrap items-center justify-between gap-3 text-sm text-danger">
                  <p>{mediaPickerErrorMessage(error, texts)}</p>
                  <Button type="button" variant="outline" size="md" onClick={retry}>
                    {texts.retry}
                  </Button>
                </div>
              )}
              {libraryStatus !== "error" && (
                <div className="flex min-h-11 items-center justify-center pt-2 text-center">
                  {libraryCursor !== null ? (
                    <Button
                      type="button"
                      variant="outline"
                      loading={libraryStatus === "loadingMore"}
                      disabled={busy}
                      onClick={() => void loadMoreLibrary()}
                    >
                      {texts.showMore}
                    </Button>
                  ) : (
                    <p className="text-sm text-ink-muted">{texts.endOfLibrary}</p>
                  )}
                </div>
              )}
            </>
          )}
        </div>
      </div>

      {/* Stable footer, outside the scroll area: selection summary on the
          left, Cancel then Select on the right. */}
      <div className="flex shrink-0 flex-wrap items-center gap-3 border-t border-line px-6 py-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
        <div className="flex min-w-0 flex-1 items-center gap-3" id={footerSummaryId}>
          {selectedPreviewUrl && (
            <img
              src={selectedPreviewUrl}
              alt=""
              className="h-12 w-12 shrink-0 rounded-control border border-line object-contain"
            />
          )}
          <p className="min-w-0 truncate text-sm text-ink-muted" data-picker-footer-summary>
            {footerSummary}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-3">
          {phase === "uploading" ? (
            <Button type="button" variant="outline" size="md" onClick={stopUpload}>
              {texts.stopUpload}
            </Button>
          ) : (
            <Button
              type="button"
              variant="outline"
              size="md"
              disabled={busy}
              onClick={closeDialog}
            >
              {texts.cancelSelection}
            </Button>
          )}
          <Button
            type="button"
            variant="primary"
            size="md"
            data-picker-confirm
            disabled={!canConfirm}
            loading={phase === "uploading" || phase === "applying"}
            onClick={() => void confirm()}
          >
            {texts.select}
          </Button>
        </div>
      </div>
      <p aria-live="polite" className="sr-only" data-picker-announce>{announcement}</p>
    </dialog>
  );
}

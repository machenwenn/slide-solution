"use client";

import { useEffect, useRef, useState } from "react";
import { importResponseIsCurrent } from "@/lib/graphic-import";
import { rememberGraphicMediaDescriptor, type GraphicMediaRequest } from "./media-resolver";

export interface GraphicImportDescriptor {
  readonly assetId: string;
  readonly width: number;
  readonly height: number;
  readonly mime: string;
}

export type GraphicImportStatus = "idle" | "loading" | "success" | "error";

export function useGraphicImport({
  deckId,
  targetKey,
  cacheRequest,
  disabled,
  trackOperation,
  associate,
}: {
  deckId: string;
  targetKey: string;
  cacheRequest: GraphicMediaRequest;
  disabled: boolean;
  trackOperation: <T>(promise: Promise<T>) => Promise<T | null>;
  associate: (descriptor: GraphicImportDescriptor) => boolean;
}) {
  const [status, setStatus] = useState<GraphicImportStatus>("idle");
  const [errorCode, setErrorCode] = useState<string | null>(null);
  const generation = useRef(0);
  const mounted = useRef(true);
  const target = useRef("");
  const abort = useRef<AbortController | null>(null);
  const file = useRef<File | null>(null);
  const operationKey = useRef("");
  useEffect(() => {
    mounted.current = true;
    target.current = targetKey;
    file.current = null;
    operationKey.current = "";
    setStatus("idle");
    setErrorCode(null);
    return () => {
      mounted.current = false;
      generation.current += 1;
      abort.current?.abort();
    };
  }, [targetKey]);

  const startImport = async (selected?: File) => {
    if (selected) {
      file.current = selected;
      operationKey.current = crypto.randomUUID();
    }
    const currentFile = file.current;
    if (!currentFile || disabled) return;
    abort.current?.abort();
    const controller = new AbortController();
    abort.current = controller;
    const currentGeneration = ++generation.current;
    const currentTarget = target.current;
    const currentOperationKey = operationKey.current;
    setStatus("loading");
    setErrorCode(null);
    const form = new FormData();
    form.set("deckId", deckId);
    form.set("operationKey", currentOperationKey);
    form.set("file", currentFile);
    const operation = (async () => {
      try {
        const response = await fetch("/api/media", {
          method: "POST",
          credentials: "same-origin",
          body: form,
          signal: controller.signal,
        });
        const body = await response.json() as GraphicImportDescriptor & {
          readonly error?: { readonly code?: string };
        };
        if (!response.ok) throw new Error(body.error?.code ?? "MEDIA_IMPORT_FAILED");
        if (!importResponseIsCurrent({
          mounted: mounted.current,
          generation: generation.current,
          currentGeneration,
          target: target.current,
          currentTarget,
        })) return;
        if (!rememberGraphicMediaDescriptor(body, cacheRequest)) throw new Error("MEDIA_IMPORT_FAILED");
        if (!associate(body)) return;
        if (mounted.current && generation.current === currentGeneration) setStatus("success");
      } catch (error) {
        if (controller.signal.aborted) return;
        if (mounted.current && generation.current === currentGeneration) {
          setStatus("error");
          setErrorCode(error instanceof Error ? error.message : "MEDIA_IMPORT_FAILED");
        }
      }
    })();
    await trackOperation(operation);
  };

  const cancelImport = () => {
    generation.current += 1;
    abort.current?.abort();
    setStatus("idle");
  };

  return { status, errorCode, startImport, cancelImport };
}

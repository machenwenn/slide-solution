"use client";

import { useEffect, useState, type ComponentType } from "react";
import { t } from "@slide-solution/shared";
import { Button } from "@slide-solution/ui";
import { resolveSlideModule } from "./slide-module-loader";
import type { SlideEditorProps } from "./types";

type ContentEditorComponent = ComponentType<SlideEditorProps>;

type ContentEditorState =
  | { readonly slideId: string; readonly attempt: number; readonly status: "loading" }
  | { readonly slideId: string; readonly attempt: number; readonly status: "error" }
  | {
      readonly slideId: string;
      readonly attempt: number;
      readonly status: "ready";
      readonly Component: ContentEditorComponent;
    };

async function loadContentEditor(): Promise<ContentEditorComponent> {
  const module = await import("./content-editor");
  return module.ContentEditor;
}

export function ContentEditorLoader(props: SlideEditorProps) {
  const { slide } = props;
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<ContentEditorState>({
    slideId: slide.id,
    attempt: 0,
    status: "loading",
  });

  useEffect(() => {
    let active = true;
    void resolveSlideModule(slide.id, loadContentEditor, () => active).then((result) => {
      if (result.status === "stale") return;
      if (result.status === "error") {
        setState({ slideId: result.slideId, attempt, status: "error" });
        return;
      }
      setState({
        slideId: result.slideId,
        attempt,
        status: "ready",
        Component: result.module,
      });
    });
    return () => {
      active = false;
    };
  }, [slide.id, attempt]);

  const current = state.slideId === slide.id && state.attempt === attempt
    ? state
    : { slideId: slide.id, attempt, status: "loading" as const };

  if (current.status === "loading") {
    return <p role="status" className="text-sm text-ink-muted">{t("editor.content_editor_loading")}</p>;
  }
  if (current.status === "error") {
    return (
      <div role="alert" className="flex flex-col items-start gap-3 text-sm">
        <p className="text-danger">{t("editor.content_editor_load_error")}</p>
        <Button type="button" variant="outline" size="sm" onClick={() => setAttempt((value) => value + 1)}>
          {t("editor.retry")}
        </Button>
      </div>
    );
  }
  const Editor = current.Component;
  return <Editor {...props} />;
}

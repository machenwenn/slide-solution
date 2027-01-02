"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { t } from "@slide-solution/shared";
import { IconButton } from "@slide-solution/ui";

interface MenuPosition {
  readonly left: number;
  readonly top: number;
}

export function SlideActionsMenu({
  slideId,
  label,
  index,
  total,
  onMove,
  onDelete,
}: {
  readonly slideId: string;
  readonly label: string;
  readonly index: number;
  readonly total: number;
  readonly onMove: (toIndex: number) => void;
  readonly onDelete: () => void;
}) {
  const menuId = useId();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [position, setPosition] = useState<MenuPosition | null>(null);

  const close = useCallback((restoreFocus = false) => {
    setOpen(false);
    setPosition(null);
    if (restoreFocus) {
      requestAnimationFrame(() => triggerRef.current?.focus());
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    const updatePosition = () => {
      const trigger = triggerRef.current;
      const menu = menuRef.current;
      if (!trigger || !menu) return;
      const rect = trigger.getBoundingClientRect();
      const width = menu.offsetWidth;
      const height = menu.offsetHeight;
      const margin = 8;
      const gap = 4;
      const left = Math.max(margin, Math.min(
        rect.right - width,
        window.innerWidth - width - margin,
      ));
      const below = rect.bottom + gap;
      const top = below + height <= window.innerHeight - margin
        ? below
        : Math.max(margin, rect.top - height - gap);
      setPosition({ left, top });
    };
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target;
      if (!(target instanceof Node)) return;
      if (!triggerRef.current?.contains(target) && !menuRef.current?.contains(target)) {
        close();
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopImmediatePropagation();
      close(true);
    };
    updatePosition();
    const frame = requestAnimationFrame(() => {
      updatePosition();
      const first = menuRef.current?.querySelector<HTMLButtonElement>("[role='menuitem']:not(:disabled)");
      first?.focus();
    });
    window.addEventListener("resize", updatePosition);
    document.addEventListener("scroll", updatePosition, true);
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown, true);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("resize", updatePosition);
      document.removeEventListener("scroll", updatePosition, true);
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown, true);
    };
  }, [close, open]);

  const onMenuKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (!["ArrowDown", "ArrowUp", "Home", "End", "Tab"].includes(event.key)) return;
    if (event.key === "Tab") {
      close();
      return;
    }
    event.preventDefault();
    const items = Array.from(menuRef.current?.querySelectorAll<HTMLButtonElement>("[role='menuitem']:not(:disabled)") ?? []);
    if (items.length === 0) return;
    const current = items.indexOf(document.activeElement as HTMLButtonElement);
    const next = event.key === "Home"
      ? 0
      : event.key === "End"
        ? items.length - 1
        : event.key === "ArrowDown"
          ? (current + 1 + items.length) % items.length
          : (current - 1 + items.length) % items.length;
    items[next]?.focus();
  };

  return (
    <div
      className="absolute right-1 top-1 z-20"
      onPointerDown={(event) => event.stopPropagation()}
      onClick={(event) => event.stopPropagation()}
    >
      <IconButton
        ref={triggerRef}
        label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        data-slide-actions={slideId}
        onClick={() => {
          if (open) close(true);
          else setOpen(true);
        }}
        className="border border-line bg-surface/95 text-ink"
      >
        <svg viewBox="0 0 24 24" fill="currentColor" className="h-4 w-4" aria-hidden="true">
          <circle cx="5" cy="12" r="1.7" />
          <circle cx="12" cy="12" r="1.7" />
          <circle cx="19" cy="12" r="1.7" />
        </svg>
      </IconButton>
      {open && typeof document !== "undefined" ? createPortal(
        <div
          ref={menuRef}
          id={menuId}
          role="menu"
          aria-label={label}
          data-slide-actions-menu={slideId}
          onPointerDown={(event) => event.stopPropagation()}
          onClick={(event) => event.stopPropagation()}
          onKeyDown={onMenuKeyDown}
          className="fixed z-[70] flex w-44 flex-col gap-1 rounded-card border border-line-strong bg-surface p-2 text-ink shadow-raised"
          style={{
            left: position?.left ?? 0,
            top: position?.top ?? 0,
            visibility: position ? "visible" : "hidden",
          }}
        >
          <button
            type="button"
            role="menuitem"
            data-slide-action="up"
            disabled={index === 0}
            onClick={() => {
              close(true);
              onMove(index - 1);
            }}
            className="flex min-h-11 items-center rounded-control px-3 text-left text-sm hover:bg-surface-muted focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary disabled:opacity-40"
          >
            {t("editor.up")}
          </button>
          <button
            type="button"
            role="menuitem"
            data-slide-action="down"
            disabled={index === total - 1}
            onClick={() => {
              close(true);
              onMove(index + 1);
            }}
            className="flex min-h-11 items-center rounded-control px-3 text-left text-sm hover:bg-surface-muted focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary disabled:opacity-40"
          >
            {t("editor.down")}
          </button>
          <button
            type="button"
            role="menuitem"
            data-slide-action="delete"
            onClick={() => {
              close(true);
              onDelete();
            }}
            className="flex min-h-11 items-center rounded-control px-3 text-left text-sm text-danger hover:bg-danger/10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"
          >
            {t("editor.delete")}
          </button>
        </div>,
        document.body,
      ) : null}
    </div>
  );
}

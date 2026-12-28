"use client";

import type { HTMLAttributes, ReactNode } from "react";

// Base surfaces of the design system (see DESIGN.md §5). Presentational only.
//
// Shadow policy (DESIGN.md §4): a structural border provides sufficient
// separation, so the default Card carries no shadow. `raised` is reserved for
// genuinely floating surfaces (dialogs, popovers, drag overlays).

export interface CardProps extends HTMLAttributes<HTMLDivElement> {
  children: ReactNode;
  raised?: boolean;
}

export function Card({ children, raised = false, className = "", ...rest }: CardProps) {
  return (
    <div
      className={`rounded-card bg-surface p-6 text-ink ${
        raised ? "shadow-raised" : "border border-line"
      } ${className}`}
      {...rest}
    >
      {children}
    </div>
  );
}

export interface PanelProps extends HTMLAttributes<HTMLDivElement> {
  children: ReactNode;
}

/** Muted secondary zone (surface-muted background, no shadow, no border). */
export function Panel({ children, className = "", ...rest }: PanelProps) {
  return (
    <div className={`rounded-card bg-surface-muted p-6 ${className}`} {...rest}>
      {children}
    </div>
  );
}

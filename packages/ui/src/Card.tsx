"use client";

import type { HTMLAttributes, ReactNode } from "react";

// Base surfaces of the design system (see DESIGN.md §5). Presentational only.
//
// Shadow policy (DESIGN.md §4): a structural border provides sufficient
// separation, so the default Card carries no shadow. `raised` is reserved for
// genuinely floating surfaces (dialogs, popovers, drag overlays).
//
// Padding is an explicit prop (not a className override): two conflicting
// padding utilities in one class list would resolve by stylesheet order,
// not by class order, so overrides through className are unreliable.

export type CardPadding = "none" | "sm" | "md" | "lg";

const CARD_PADDING: Record<CardPadding, string> = {
  none: "",
  sm: "p-4",
  md: "p-6",
  lg: "p-8",
};

export interface CardProps extends HTMLAttributes<HTMLDivElement> {
  children: ReactNode;
  raised?: boolean;
  /** Inner padding: sm 16px, md 24px (default, standard card padding), lg 32px. */
  padding?: CardPadding;
}

export function Card({
  children,
  raised = false,
  padding = "md",
  className = "",
  ...rest
}: CardProps) {
  return (
    <div
      className={`rounded-card bg-surface text-ink ${CARD_PADDING[padding]} ${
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
  padding?: CardPadding;
}

/** Muted secondary zone (surface-muted background, no shadow, no border). */
export function Panel({ children, padding = "md", className = "", ...rest }: PanelProps) {
  return (
    <div className={`rounded-card bg-surface-muted ${CARD_PADDING[padding]} ${className}`} {...rest}>
      {children}
    </div>
  );
}

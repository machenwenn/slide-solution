"use client";

import type { HTMLAttributes, ReactNode } from "react";

// Base surfaces of the design system (see DESIGN.md §5). Presentational only.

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

/** Muted secondary zone (surface-muted background, no shadow). */
export function Panel({ children, padding = "md", className = "", ...rest }: PanelProps) {
  return (
    <div className={`rounded-card bg-surface-muted ${CARD_PADDING[padding]} ${className}`} {...rest}>
      {children}
    </div>
  );
}

"use client";

import type { ButtonHTMLAttributes, ReactNode, Ref } from "react";
import {
  buttonClassName,
  type ButtonSize,
  type ButtonVariant,
} from "./button-styles";

// Base button of the design system (see DESIGN.md §5). Presentational only:
// no Socket.IO, no business logic. Variants and sizes follow the design system;
// the loading state keeps the button's size to avoid layout shifts. The class
// builder lives in ./button-styles (no "use client") so server components can
// style Link-rendered actions with the same buttonClassName().

export type { ButtonVariant, ButtonSize } from "./button-styles";

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
  icon?: ReactNode;
  /** React 19: ref is a regular prop. */
  ref?: Ref<HTMLButtonElement>;
}

export function Button({
  variant = "primary",
  size = "md",
  loading = false,
  icon,
  disabled,
  className = "",
  children,
  type = "button",
  ref,
  ...rest
}: ButtonProps) {
  return (
    <button
      ref={ref}
      type={type}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      className={buttonClassName({ variant, size, className })}
      {...rest}
    >
      {loading && (
        <span
          aria-hidden="true"
          className="h-4 w-4 animate-spin rounded-full border-2 border-current border-t-transparent"
        />
      )}
      {icon}
      {children}
    </button>
  );
}

export type IconButtonSize = "sm" | "md";

export interface IconButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  label: string; // required: icon-only buttons must be named
  /** sm = 36px compact (dense desktop toolbars), md = 44px standard. */
  size?: IconButtonSize;
  loading?: boolean;
  ref?: Ref<HTMLButtonElement>;
}

const ICON_BUTTON_SIZES: Record<IconButtonSize, string> = {
  sm: "h-9 w-9",
  md: "h-11 w-11",
};

// Borderless ghost icon button for secondary icon actions (move, delete,
// close, undo, redo): subtle hover and focus states, no permanent border.
export function IconButton({
  label,
  size = "md",
  loading = false,
  disabled,
  className = "",
  children,
  type = "button",
  ref,
  ...rest
}: IconButtonProps) {
  return (
    <button
      ref={ref}
      type={type}
      aria-label={label}
      title={label}
      disabled={disabled || loading}
      className={`inline-flex items-center justify-center rounded-control text-ink-muted transition-colors duration-fast hover:bg-surface-muted hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:opacity-50 disabled:pointer-events-none ${ICON_BUTTON_SIZES[size]} ${className}`}
      {...rest}
    >
      {children}
    </button>
  );
}

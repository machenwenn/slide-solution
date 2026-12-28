"use client";

import type { ButtonHTMLAttributes, ReactNode, Ref } from "react";

// Base button of the design system (see DESIGN.md §5). Presentational only:
// no Socket.IO, no business logic. Variants and sizes follow the design system;
// the loading state keeps the button's size to avoid layout shifts.
//
// Radius policy (DESIGN.md §4): primary action buttons (primary, destructive,
// success) are fully rounded pills; secondary controls (secondary, outline,
// ghost) use the 12px control radius. Shadows are reserved for floating
// elements, so no variant carries a shadow.

export type ButtonVariant =
  | "primary"
  | "secondary"
  | "outline"
  | "ghost"
  | "destructive"
  | "success";
export type ButtonSize = "sm" | "md" | "lg";

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
  icon?: ReactNode;
  /** React 19: ref is a regular prop. */
  ref?: Ref<HTMLButtonElement>;
}

const VARIANTS: Record<ButtonVariant, string> = {
  primary: "bg-primary text-on-primary hover:bg-primary-hover active:bg-primary-active",
  secondary: "bg-surface-muted text-ink hover:bg-line",
  outline:
    "border border-primary text-primary hover:bg-primary-soft bg-transparent",
  ghost: "text-ink-muted hover:bg-surface-muted hover:text-ink bg-transparent",
  destructive: "bg-danger text-on-primary hover:opacity-90 active:opacity-80",
  success: "bg-success text-on-primary hover:opacity-90 active:opacity-80",
};

// Primary action variants are pills; secondary controls use the control radius.
const RADII: Record<ButtonVariant, string> = {
  primary: "rounded-pill",
  secondary: "rounded-control",
  outline: "rounded-control",
  ghost: "rounded-control",
  destructive: "rounded-pill",
  success: "rounded-pill",
};

const SIZES: Record<ButtonSize, string> = {
  sm: "h-9 px-3 text-sm",
  md: "h-11 px-5 text-base",
  lg: "h-13 px-6 text-base",
};

// Shared class builder so Link-rendered actions (navigation links styled as
// buttons) can reuse the exact Button styling instead of duplicating it.
export function buttonClassName({
  variant = "primary",
  size = "md",
  className = "",
}: {
  variant?: ButtonVariant;
  size?: ButtonSize;
  className?: string;
} = {}): string {
  return `inline-flex items-center justify-center gap-2 font-semibold transition-colors duration-fast focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:opacity-50 disabled:pointer-events-none ${VARIANTS[variant]} ${RADII[variant]} ${SIZES[size]} ${className}`;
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

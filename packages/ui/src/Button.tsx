"use client";

import type { ButtonHTMLAttributes, ReactNode, Ref } from "react";

// Base button of the design system (see DESIGN.md §5). Presentational only:
// no Socket.IO, no business logic. Variants and sizes follow the design system;
// the loading state keeps the button's size to avoid layout shifts.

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
  primary:
    "bg-primary text-white hover:bg-primary-hover active:bg-primary-active shadow-card",
  secondary: "bg-surface-muted text-ink hover:bg-line",
  outline:
    "border border-primary text-primary hover:bg-primary-soft bg-transparent",
  ghost: "text-ink-muted hover:bg-surface-muted hover:text-ink bg-transparent",
  destructive: "bg-danger text-white hover:opacity-90 active:opacity-80",
  success: "bg-success text-white hover:opacity-90 active:opacity-80",
};

const SIZES: Record<ButtonSize, string> = {
  sm: "h-9 px-3 text-sm rounded-control",
  md: "h-11 px-5 text-base rounded-pill",
  lg: "h-[52px] px-6 text-base rounded-pill",
};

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
      className={`inline-flex items-center justify-center gap-2 font-semibold transition-colors duration-fast focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:opacity-50 disabled:pointer-events-none ${VARIANTS[variant]} ${SIZES[size]} ${className}`}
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

export interface IconButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  label: string; // required: icon-only buttons must be named
  loading?: boolean;
}

export function IconButton({
  label,
  loading = false,
  disabled,
  className = "",
  children,
  type = "button",
  ...rest
}: IconButtonProps) {
  return (
    <button
      type={type}
      aria-label={label}
      title={label}
      disabled={disabled || loading}
      className={`inline-flex h-11 w-11 items-center justify-center rounded-control text-ink-muted transition-colors duration-fast hover:bg-surface-muted hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:opacity-50 disabled:pointer-events-none ${className}`}
      {...rest}
    >
      {children}
    </button>
  );
}

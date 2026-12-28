// Pure button class builder (see DESIGN.md §5). This module deliberately has
// no "use client" directive: server components may call buttonClassName()
// to style Link-rendered actions, while client components use it through
// Button. Keep it free of React and browser APIs.

export type ButtonVariant =
  | "primary"
  | "secondary"
  | "outline"
  | "ghost"
  | "destructive"
  | "success";
export type ButtonSize = "sm" | "md" | "lg";

// Radius policy (DESIGN.md §4): primary action buttons (primary, destructive,
// success) are fully rounded pills; secondary controls (secondary, outline,
// ghost) use the 12px control radius. Shadows are reserved for floating
// elements, so no variant carries a shadow.
const VARIANTS: Record<ButtonVariant, string> = {
  primary: "bg-primary text-on-primary hover:bg-primary-hover active:bg-primary-active",
  secondary: "bg-surface-muted text-ink hover:bg-line",
  outline:
    "border border-primary text-primary hover:bg-primary-soft bg-transparent",
  ghost: "text-ink-muted hover:bg-surface-muted hover:text-ink bg-transparent",
  destructive: "bg-danger text-on-primary hover:opacity-90 active:opacity-80",
  success: "bg-success text-on-primary hover:opacity-90 active:opacity-80",
};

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
// buttons) reuse the exact Button styling instead of duplicating it. Safe to
// call from server components: it only concatenates static class strings.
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

export type ButtonVariant =
  | "primary"
  | "secondary"
  | "outline"
  | "ghost"
  | "destructive"
  | "success";

export type ButtonSize = "sm" | "md" | "lg";

const VARIANTS: Record<ButtonVariant, string> = {
  primary: "bg-primary text-on-primary hover:bg-primary-hover active:bg-primary-active",
  secondary: "bg-surface-muted text-ink hover:bg-line",
  outline: "border border-primary text-primary hover:bg-primary-soft bg-transparent",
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
  sm: "h-9 px-3 text-sm after:absolute after:-inset-1 after:content-['']",
  md: "h-11 px-5 text-base",
  lg: "h-13 px-6 text-base",
};

const POSITION_UTILITIES = new Set(["absolute", "fixed", "relative", "sticky"]);

export function buttonPositionClassName(className: string): string {
  const positioned = className.split(/\s+/).some((token) => {
    if (token.includes(":")) return false;
    const utility = token.replace(/^!|!$/g, "");
    return POSITION_UTILITIES.has(utility);
  });
  return positioned ? "" : "relative";
}

export function buttonClassName({
  variant = "primary",
  size = "md",
  className = "",
}: {
  variant?: ButtonVariant;
  size?: ButtonSize;
  className?: string;
} = {}): string {
  return `${buttonPositionClassName(className)} inline-flex items-center justify-center gap-2 font-semibold transition-colors duration-fast focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:opacity-50 disabled:pointer-events-none ${VARIANTS[variant]} ${RADII[variant]} ${SIZES[size]} ${className}`.trim();
}

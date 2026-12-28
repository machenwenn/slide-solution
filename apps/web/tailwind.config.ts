import type { Config } from "tailwindcss";

// Design tokens live in globals.css as CSS custom properties (see DESIGN.md)
// and are exposed here as Tailwind theme values, e.g. bg-surface, text-ink,
// rounded-card, shadow-card. [data-theme="stage"] switches the same tokens to
// the dark projector variant without changing component code.
const config: Config = {
  content: ["./src/**/*.{ts,tsx}", "../../packages/ui/src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        canvas: "rgb(var(--color-canvas) / <alpha-value>)",
        surface: "rgb(var(--color-surface) / <alpha-value>)",
        "surface-muted": "rgb(var(--color-surface-muted) / <alpha-value>)",
        ink: "rgb(var(--color-ink) / <alpha-value>)",
        "ink-muted": "rgb(var(--color-ink-muted) / <alpha-value>)",
        line: "rgb(var(--color-line) / <alpha-value>)",
        "line-strong": "rgb(var(--color-line-strong) / <alpha-value>)",
        primary: {
          DEFAULT: "rgb(var(--color-primary) / <alpha-value>)",
          hover: "rgb(var(--color-primary-hover) / <alpha-value>)",
          active: "rgb(var(--color-primary-active) / <alpha-value>)",
          soft: "rgb(var(--color-primary-soft) / <alpha-value>)",
        },
        success: "rgb(var(--color-success) / <alpha-value>)",
        danger: "rgb(var(--color-danger) / <alpha-value>)",
        warning: "rgb(var(--color-warning) / <alpha-value>)",
        "on-primary": "rgb(var(--color-on-primary) / <alpha-value>)",
        accent: "rgb(var(--color-accent) / <alpha-value>)",
        scrim: "rgb(var(--color-scrim) / <alpha-value>)",
        // Semantic quiz-option palette: light tints on workspace surfaces,
        // deep 950 + light text on the stage theme (see globals.css).
        opt: {
          1: {
            bg: "rgb(var(--opt-1-bg) / <alpha-value>)",
            fg: "rgb(var(--opt-1-fg) / <alpha-value>)",
            border: "rgb(var(--opt-1-border) / <alpha-value>)",
            bar: "rgb(var(--opt-1-bar) / <alpha-value>)",
          },
          2: {
            bg: "rgb(var(--opt-2-bg) / <alpha-value>)",
            fg: "rgb(var(--opt-2-fg) / <alpha-value>)",
            border: "rgb(var(--opt-2-border) / <alpha-value>)",
            bar: "rgb(var(--opt-2-bar) / <alpha-value>)",
          },
          3: {
            bg: "rgb(var(--opt-3-bg) / <alpha-value>)",
            fg: "rgb(var(--opt-3-fg) / <alpha-value>)",
            border: "rgb(var(--opt-3-border) / <alpha-value>)",
            bar: "rgb(var(--opt-3-bar) / <alpha-value>)",
          },
          4: {
            bg: "rgb(var(--opt-4-bg) / <alpha-value>)",
            fg: "rgb(var(--opt-4-fg) / <alpha-value>)",
            border: "rgb(var(--opt-4-border) / <alpha-value>)",
            bar: "rgb(var(--opt-4-bar) / <alpha-value>)",
          },
          fallback: {
            bg: "rgb(var(--opt-fallback-bg) / <alpha-value>)",
            fg: "rgb(var(--opt-fallback-fg) / <alpha-value>)",
            border: "rgb(var(--opt-fallback-border) / <alpha-value>)",
            bar: "rgb(var(--opt-fallback-bar) / <alpha-value>)",
          },
        },
      },
      borderRadius: {
        sm: "var(--radius-sm)",
        md: "var(--radius-md)",
        lg: "var(--radius-lg)",
        xl: "var(--radius-xl)",
        pill: "var(--radius-pill)",
        card: "var(--radius-lg)",
        control: "var(--radius-md)",
      },
      boxShadow: {
        card: "var(--shadow-card)",
        raised: "var(--shadow-raised)",
      },
      fontFamily: {
        sans: [
          "DM Sans",
          "ui-sans-serif",
          "system-ui",
          "-apple-system",
          "Segoe UI",
          "Roboto",
          "PingFang SC",
          "Hiragino Sans GB",
          "Microsoft YaHei",
          "sans-serif",
        ],
      },
      transitionDuration: {
        fast: "var(--duration-fast)",
        normal: "var(--duration-normal)",
        slow: "var(--duration-slow)",
      },
      spacing: {
        // 52px — the lg button height (DESIGN.md §5), off the default scale.
        13: "3.25rem",
      },
    },
  },
  plugins: [],
};

export default config;

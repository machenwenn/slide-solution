"use client";

import type {
  InputHTMLAttributes,
  Ref,
  SelectHTMLAttributes,
  TextareaHTMLAttributes,
} from "react";

// Base form controls (see DESIGN.md §5). Presentational only; labels and
// error copy always come from the i18n tables via the caller.
//
// Sizes (DESIGN.md §4): sm = 36px compact controls for dense desktop editing
// environments, md = 44px standard controls for regular forms. Mobile touch
// targets stay >= 44px via the md default.

export type ControlSize = "sm" | "md";

const CONTROL_BASE =
  "w-full rounded-control border border-line-strong bg-surface text-ink placeholder:text-ink-muted/60 transition-colors duration-fast focus:outline-none focus:ring-2 focus:ring-primary/50 focus:border-primary disabled:opacity-50";

const CONTROL_SIZES: Record<ControlSize, string> = {
  sm: "h-9 px-3 text-sm",
  md: "h-11 px-3 text-base",
};

export interface InputProps
  extends Omit<InputHTMLAttributes<HTMLInputElement>, "size"> {
  size?: ControlSize;
  /** React 19: ref is a regular prop. */
  ref?: Ref<HTMLInputElement>;
}

export function Input({ size = "md", className = "", ref, ...rest }: InputProps) {
  return <input ref={ref} className={`${CONTROL_BASE} ${CONTROL_SIZES[size]} ${className}`} {...rest} />;
}

const TEXTAREA_SIZES: Record<ControlSize, string> = {
  sm: "min-h-16 py-2 text-sm",
  md: "min-h-24 py-2 text-base",
};

export interface TextareaProps extends TextareaHTMLAttributes<HTMLTextAreaElement> {
  size?: ControlSize;
  /** React 19: ref is a regular prop. */
  ref?: Ref<HTMLTextAreaElement>;
}

export function Textarea({ size = "md", className = "", ref, ...rest }: TextareaProps) {
  return (
    <textarea
      ref={ref}
      className={`${CONTROL_BASE} ${TEXTAREA_SIZES[size]} ${className}`}
      {...rest}
    />
  );
}

export interface SelectProps
  extends Omit<SelectHTMLAttributes<HTMLSelectElement>, "size"> {
  size?: ControlSize;
  /** React 19: ref is a regular prop. */
  ref?: Ref<HTMLSelectElement>;
}

export function Select({ size = "md", className = "", ref, children, ...rest }: SelectProps) {
  return (
    <select ref={ref} className={`${CONTROL_BASE} ${CONTROL_SIZES[size]} ${className}`} {...rest}>
      {children}
    </select>
  );
}

export interface FieldProps {
  label: string;
  htmlFor?: string;
  error?: string;
  hint?: string;
  children: React.ReactNode;
}

/** Label + control + hint/error slot, stacked. 8px label-to-control gap. */
export function Field({ label, htmlFor, error, hint, children }: FieldProps) {
  return (
    <div className="flex flex-col gap-2">
      <label htmlFor={htmlFor} className="text-sm font-medium text-ink">
        {label}
      </label>
      {children}
      {error ? (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      ) : hint ? (
        <p className="text-sm text-ink-muted">{hint}</p>
      ) : null}
    </div>
  );
}

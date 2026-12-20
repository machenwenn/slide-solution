"use client";

import type { InputHTMLAttributes, TextareaHTMLAttributes } from "react";

// Base form controls (see DESIGN.md §5). Presentational only; labels and
// error copy always come from the i18n tables via the caller.

const CONTROL =
  "w-full rounded-control border border-line-strong bg-surface px-3 text-base text-ink placeholder:text-ink-muted/60 transition-colors duration-fast focus:outline-none focus:ring-2 focus:ring-primary/50 focus:border-primary disabled:opacity-50 h-11";

export interface InputProps extends InputHTMLAttributes<HTMLInputElement> {}

export function Input({ className = "", ...rest }: InputProps) {
  return <input className={`${CONTROL} ${className}`} {...rest} />;
}

export interface TextareaProps extends TextareaHTMLAttributes<HTMLTextAreaElement> {}

export function Textarea({ className = "", ...rest }: TextareaProps) {
  return (
    <textarea
      className={`${CONTROL} h-auto min-h-24 py-2.5 ${className}`}
      {...rest}
    />
  );
}

export interface FieldProps {
  label: string;
  htmlFor?: string;
  error?: string;
  hint?: string;
  children: React.ReactNode;
}

/** Label + control + hint/error slot, stacked. */
export function Field({ label, htmlFor, error, hint, children }: FieldProps) {
  return (
    <div className="flex flex-col gap-1.5">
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

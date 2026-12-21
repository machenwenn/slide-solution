"use client";

import { useState, type ChangeEvent } from "react";

import { t } from "@slide-solution/shared";
import { Field, Input, useLocale } from "@slide-solution/ui";

// Password field with a show/hide toggle (spec §5). The placeholder stays the
// localized "Password (min 8 chars)" so existing tests keep matching it; the
// visible label and the min-8 hint sit above/below the control.

export interface PasswordInputProps {
  id: string;
  label: string;
  hint?: string;
  placeholder: string;
  value: string;
  onChange: (e: ChangeEvent<HTMLInputElement>) => void;
  autoComplete: string;
}

export function PasswordInput({
  id,
  label,
  hint,
  placeholder,
  value,
  onChange,
  autoComplete,
}: PasswordInputProps) {
  useLocale();
  const [show, setShow] = useState(false);
  return (
    <Field label={label} htmlFor={id} hint={hint}>
      <div className="relative">
        <Input
          id={id}
          type={show ? "text" : "password"}
          required
          minLength={8}
          placeholder={placeholder}
          value={value}
          onChange={onChange}
          autoComplete={autoComplete}
          className="pr-12"
        />
        <button
          type="button"
          onClick={() => setShow((s) => !s)}
          aria-label={show ? t("login.hide_password") : t("login.show_password")}
          aria-pressed={show}
          className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded-control p-1.5 text-ink-muted transition-colors duration-fast hover:bg-surface-muted hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"
        >
          {show ? (
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" className="h-5 w-5" aria-hidden="true">
              <path d="M3 3l18 18" />
              <path d="M10.6 5.1A9.8 9.8 0 0 1 12 5c5 0 9 4.5 10 7-.3.8-1 1.9-2 3M6.6 6.6C4 8.3 2.6 10.6 2 12c1 2.5 5 7 10 7 1.4 0 2.7-.3 3.8-.8" />
              <path d="M9.9 9.9a3 3 0 0 0 4.2 4.2" />
            </svg>
          ) : (
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" className="h-5 w-5" aria-hidden="true">
              <path d="M2 12c1-2.5 5-7 10-7s9 4.5 10 7c-1 2.5-5 7-10 7s-9-4.5-10-7z" />
              <circle cx="12" cy="12" r="3" />
            </svg>
          )}
        </button>
      </div>
    </Field>
  );
}

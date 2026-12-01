import { LOCALES, TABLES, en, type Locale } from "./generated";

// i18n string layer. Locales are data: one YAML file per language in
// ./locales/*.yaml, compiled to ./generated.ts by `pnpm i18n:gen` (the `yaml`
// parser is a devDependency and never ships to the browser). Key parity across
// locales is enforced twice: at generation time (i18n-gen.mjs) and at compile
// time (STRINGS is Record<Locale, Record<StringKey, string>>, StringKey = keyof en).
// UI copy itself stays out of the code: add a language = add one YAML file.

export { LOCALES };
export type { Locale };

export const DEFAULT_LOCALE: Locale = "en";

export type StringKey = keyof typeof en;

/** Locale -> key -> string. Every locale must define every key (type-enforced). */
export const STRINGS: Record<Locale, Record<StringKey, string>> = TABLES;

const LOCALE_STORAGE_KEY = "slide_solution_locale";

export function isLocale(value: unknown): value is Locale {
  return typeof value === "string" && (LOCALES as readonly string[]).includes(value);
}

/**
 * Active locale: localStorage override (set by the LocaleSwitcher), then the
 * browser language, then the default. Server-side there is no window, so this
 * returns DEFAULT_LOCALE (server-rendered pages render in the default locale).
 */
export function currentLocale(): Locale {
  if (typeof window === "undefined") return DEFAULT_LOCALE;
  try {
    const stored = window.localStorage.getItem(LOCALE_STORAGE_KEY);
    if (isLocale(stored)) return stored;
    const nav = (navigator.language ?? "").toLowerCase();
    const prefix = nav.split("-")[0] ?? "";
    const match = LOCALES.find((l) => l.toLowerCase().split("-")[0] === prefix);
    return match ?? DEFAULT_LOCALE;
  } catch {
    return DEFAULT_LOCALE;
  }
}

/** Persists the locale choice (client-side only). */
export function setLocale(locale: Locale): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(LOCALE_STORAGE_KEY, locale);
  } catch {
    // private mode etc.: ignore, the in-memory default still applies
  }
}

/**
 * Looks up a UI string and interpolates `{param}` placeholders.
 * Falls back to the default locale, then to the key itself.
 */
export function t(
  key: StringKey,
  params?: Record<string, string | number>,
  locale: Locale = currentLocale(),
): string {
  const table: Record<StringKey, string> =
    STRINGS[locale] ?? STRINGS[DEFAULT_LOCALE];
  let out = table[key] ?? STRINGS[DEFAULT_LOCALE][key] ?? key;
  if (params) {
    for (const [name, value] of Object.entries(params)) {
      out = out.replaceAll(`{${name}}`, String(value));
    }
  }
  return out;
}

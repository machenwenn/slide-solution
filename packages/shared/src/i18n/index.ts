import { LOCALES, TABLES, type en, type Locale } from "./generated";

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
 * Detector: localStorage override (set by the LocaleSwitcher), then the
 * browser language, then the default. CLIENT-ONLY and must only be called
 * after mount — during SSR/first client render there is no window and the
 * active locale must stay DEFAULT_LOCALE or hydration mismatches.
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

// Reactive active locale. Starts at DEFAULT_LOCALE on BOTH server and client
// (so the first client render matches the SSR HTML — no hydration mismatch);
// the LocaleProvider switches it to the detected locale after mount, and the
// LocaleSwitcher changes it live without any page reload.
let activeLocale: Locale = DEFAULT_LOCALE;
// Client-only: false until the first mount effect ran. While hydration is in
// progress, getActiveLocale() must return the default locale so t() in the
// hydration render matches the (always default-locale) server HTML — even if a
// stored locale exists. Without this, a stored "fr" leaks into the hydration
// render and React reports "server rendered en / client rendered fr".
let hydrationComplete = false;
const localeListeners = new Set<() => void>();

export function getActiveLocale(): Locale {
  if (typeof window !== "undefined" && !hydrationComplete) return DEFAULT_LOCALE;
  return activeLocale;
}

/** Called once by the LocaleProvider mount effect: hydration is over, the real
 *  (stored/detected) locale may now be applied and rendered. */
export function markLocaleHydrationComplete(): void {
  hydrationComplete = true;
}

/** Server snapshot for useSyncExternalStore: always the default locale. */
export function getActiveLocaleServer(): Locale {
  return DEFAULT_LOCALE;
}

export function subscribeLocale(listener: () => void): () => void {
  localeListeners.add(listener);
  return () => {
    localeListeners.delete(listener);
  };
}

/** Changes the active locale and notifies subscribers (dynamic, no reload). */
export function setActiveLocale(locale: Locale): void {
  if (locale === activeLocale) return;
  activeLocale = locale;
  for (const listener of [...localeListeners]) listener();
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
  // NOTE: defaults to the reactive active locale (DEFAULT_LOCALE until the
  // provider detects the real one after mount) — NOT to currentLocale(),
  // which reads navigator and would break hydration.
  locale: Locale = getActiveLocale(),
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

/** Base key of a pluralizable string: every `<base>_one` key in en.yaml. */
export type PluralKey = {
  [K in StringKey]: K extends `${infer Base}_one` ? Base : never;
}[StringKey];

/**
 * Plural-aware lookup for count-based strings. Locale tables define
 * `<key>_one` and `<key>_other` (CLDR categories); the category is selected
 * with Intl.PluralRules for the requested locale, so e.g. French treats 0
 * and 1 as singular while English treats only 1 as singular. Languages
 * without a plural distinction (zh-CN) simply define both forms identically.
 * `count` is always passed as the {count} param.
 */
export function tPlural(
  key: PluralKey,
  count: number,
  params?: Record<string, string | number>,
  locale: Locale = getActiveLocale(),
): string {
  const category = new Intl.PluralRules(locale).select(count);
  const specific = `${key}_${category}` as StringKey;
  const fallback = `${key}_other` as StringKey;
  const chosen = specific in STRINGS[DEFAULT_LOCALE] ? specific : fallback;
  return t(chosen, { count, ...params }, locale);
}

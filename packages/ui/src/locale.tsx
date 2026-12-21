"use client";

import { useEffect, useSyncExternalStore, type ReactNode } from "react";
import {
  currentLocale,
  getActiveLocale,
  getActiveLocaleServer,
  markLocaleHydrationComplete,
  setActiveLocale,
  subscribeLocale,
  type Locale,
} from "@slide-solution/shared";

// Dynamic locale plumbing. The active locale starts at DEFAULT_LOCALE on both
// server and client (hydration-safe), then LocaleProvider detects the real
// locale (localStorage override -> navigator) after mount and switches live.
// Components that render translated strings call useLocale() once to subscribe.

export function useLocale(): Locale {
  return useSyncExternalStore(subscribeLocale, getActiveLocale, getActiveLocaleServer);
}

export function LocaleProvider({ children }: { children: ReactNode }) {
  const locale = useLocale();
  useEffect(() => {
    // After mount only: never read navigator/localStorage during render.
    // Marking hydration complete first lets getActiveLocale() return the real
    // locale from now on (during hydration it stays on the default locale so
    // the client tree matches the server HTML).
    markLocaleHydrationComplete();
    setActiveLocale(currentLocale());
  }, []);
  // Keep the document language in sync with the active locale (the initial
  // layout renders with the default locale).
  useEffect(() => {
    document.documentElement.lang = locale;
  }, [locale]);
  return <>{children}</>;
}

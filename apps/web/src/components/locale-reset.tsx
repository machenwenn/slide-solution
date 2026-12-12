"use client";

import { usePathname } from "next/navigation";

import { useEffect, useRef } from "react";

import {
  currentLocale,
  resetActiveLocaleForHydration,
  setActiveLocale,
} from "@slide-solution/shared";

/**
 * Keeps SSR HTML and the first client render in the same (default) locale on
 * every navigation: resets the active locale to the default during the render
 * of the new page (SSR is always default-locale), then re-applies the stored or
 * detected locale after mount. Without this, switching language and then
 * navigating (SPA) makes t() render e.g. French over English SSR HTML ->
 * "Hydration failed" on the new page. Mounted once in the root layout.
 */
export function LocaleReset() {
  const pathname = usePathname();
  const prev = useRef(pathname);
  if (prev.current !== pathname) {
    prev.current = pathname;
    // Idempotent render-phase reset of the external locale store so the
    // hydration render matches the server HTML (always default locale).
    resetActiveLocaleForHydration();
  }
  useEffect(() => {
    setActiveLocale(currentLocale());
  }, [pathname]);
  return null;
}

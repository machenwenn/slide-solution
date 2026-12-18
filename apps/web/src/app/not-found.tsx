"use client";

import Link from "next/link";

import { FloatingLocaleSwitcher } from "@/components/floating-locale-switcher";

import { t } from "@slide-solution/shared";

import { useLocale } from "@slide-solution/ui";

// Rendered by notFound() (e.g. /host/[pin] and /s/[pin] with an unknown or
// ended session PIN, which the server pages reject with a real 404).
export default function NotFound() {
  useLocale();
  return (
    <main className="flex min-h-screen flex-col items-center justify-center gap-4 p-8 text-center">
      <FloatingLocaleSwitcher />
      <p className="text-6xl font-bold">404</p>
      <h1 className="text-2xl font-bold">{t("not_found.title")}</h1>
      <p className="text-gray-400">{t("not_found.body")}</p>
      <Link href="/" className="underline">
        {t("login.back_home")}
      </Link>
    </main>
  );
}

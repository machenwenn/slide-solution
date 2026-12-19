"use client";

import Link from "next/link";

import { useRouter, useSearchParams } from "next/navigation";

import { Suspense, useState, type SyntheticEvent } from "react";
import { FloatingLocaleSwitcher } from "@/components/floating-locale-switcher";
import { trpc } from "@/lib/trpc";

import { t, APP_NAME } from "@slide-solution/shared";

import { useLocale } from "@slide-solution/ui";

// Where to go after a successful auth: the ?next= param when it is a safe
// internal path (starts with a single "/"), otherwise the home page.
function safeNextParam(searchParams: URLSearchParams): string {
  const next = searchParams.get("next") ?? "";
  if (!next.startsWith("/") || next.startsWith("//") || next.includes("\\")) return "/";
  if (Array.from(next).some((char) => char.charCodeAt(0) < 32)) return "/";
  try {
    // Use a fixed origin for parsing during both server rendering and hydration.
    const origin = "https://local.invalid";
    const url = new URL(next, origin);
    if (url.origin !== origin || url.pathname.startsWith("//")) return "/";
    return url.pathname + url.search + url.hash;
  } catch {
    return "/";
  }
}

export default function LoginPage() {
  return (
    <Suspense fallback={<main className="p-8">{t("app.loading")}</main>}>
      <LoginForm />
    </Suspense>
  );
}

function LoginForm() {
  useLocale();
  const router = useRouter();
  const next = safeNextParam(useSearchParams());
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);

  const mutation = trpc.auth.login.useMutation({
    onSuccess: () => {
      router.push(next);
      router.refresh();
    },
    onError: (err) => setError(err.message),
  });

  const onSubmit = (e: SyntheticEvent) => {
    e.preventDefault();
    setError(null);
    mutation.mutate({ email, password });
  };

  return (
    <main className="mx-auto max-w-sm p-4 sm:p-8">
      <FloatingLocaleSwitcher />
      <h1 className="text-2xl font-bold">{APP_NAME}</h1>
      <form onSubmit={onSubmit} className="mt-4 flex flex-col gap-3">
        <input
          type="email"
          required
          placeholder={t("login.email")}
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          className="rounded border px-3 py-3"
        />
        <input
          type="password"
          required
          minLength={8}
          placeholder={t("login.password")}
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          className="rounded border px-3 py-3"
        />
        {error && <p className="text-sm text-red-400">{error}</p>}
        <button
          type="submit"
          disabled={mutation.isPending}
          className="rounded bg-gray-100 px-3 py-3 text-gray-900 disabled:opacity-50"
        >
          {t("login.submit_login")}
        </button>
      </form>
      <p className="mt-4 text-sm text-gray-400">
        <Link href="/register" className="underline">
          {t("login.to_register")}
        </Link>
      </p>
      <p className="mt-2 text-sm text-gray-400">
        <Link href="/" className="underline">
          {t("login.back_home")}
        </Link>
      </p>
    </main>
  );
}

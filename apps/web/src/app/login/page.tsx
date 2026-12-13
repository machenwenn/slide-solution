"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useState, type SyntheticEvent } from "react";
import { trpc } from "@/lib/trpc";

import { t, APP_NAME } from "@slide-solution/shared";
import { useLocale } from "@slide-solution/ui";

// Where to go after a successful auth: the ?next= param when it is a safe
// internal path (starts with a single "/"), otherwise the home page.
function safeNextParam(searchParams: URLSearchParams): string {
  const next = searchParams.get("next") ?? "";
  return next.startsWith("/") && !next.startsWith("//") ? next : "/";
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
  const [mode, setMode] = useState<"login" | "register">("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);

  const mutation = trpc.auth[mode === "login" ? "login" : "register"].useMutation({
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
      <h1 className="text-2xl font-bold">{APP_NAME}</h1>
      <div className="mt-4 flex gap-2">
        {(["login", "register"] as const).map((m) => (
          <button
            key={m}
            type="button"
            onClick={() => setMode(m)}
            className={`rounded border px-3 py-2 capitalize ${
              mode === m ? "bg-gray-100 text-gray-900" : ""
            }`}
          >
            {m === "login" ? t("login.tab_login") : t("login.tab_register")}
          </button>
        ))}
      </div>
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
          {mode === "login" ? t("login.submit_login") : t("login.submit_register")}
        </button>
      </form>
      <p className="mt-4 text-sm text-gray-400">
        <Link href="/" className="underline">
          {t("login.back_home")}
        </Link>
      </p>
    </main>
  );
}

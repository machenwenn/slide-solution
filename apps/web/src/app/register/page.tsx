"use client";

import Link from "next/link";

import { useRouter } from "next/navigation";

import { useState, type SyntheticEvent } from "react";
import { trpc } from "@/lib/trpc";

import { t, APP_NAME } from "@slide-solution/shared";

import { useLocale } from "@slide-solution/ui";

// Dedicated registration page: creates the account in the DB and, on success,
// is automatically logged in (the register mutation sets the session cookie)
// and sent to the profile page.
export default function RegisterPage() {
  useLocale();
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);

  const mutation = trpc.auth.register.useMutation({
    onSuccess: () => {
      router.push("/profile");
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
          {t("register.submit")}
        </button>
      </form>
      <p className="mt-4 text-sm text-gray-400">
        <Link href="/login" className="underline">
          {t("register.to_login")}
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

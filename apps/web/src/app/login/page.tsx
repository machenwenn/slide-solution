"use client";

import Link from "next/link";

import { useRouter, useSearchParams } from "next/navigation";

import { Suspense, useState, type ChangeEvent, type SyntheticEvent } from "react";
import { AuthShell } from "@/components/auth/auth-shell";
import { PasswordInput } from "@/components/auth/password-input";
import { trpc } from "@/lib/trpc";
import { clearGraphicMediaDescriptorCache } from "@/components/content-graphic/media-resolver";

import { t } from "@slide-solution/shared";
import { Button, Field, Input, useLocale } from "@slide-solution/ui";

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

// Login form (spec §5): permanent labels above the fields, show/hide password
// toggle, min-8 hint, inline error, loading state on submit, explicit links
// to register, home and the participant-only path. Placeholders are unchanged
// ("Email", "Password (min 8 chars)") so existing tests keep matching.
function LoginForm() {
  useLocale();
  const router = useRouter();
  const next = safeNextParam(useSearchParams());
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);

  const mutation = trpc.auth.login.useMutation({
    onSuccess: () => {
      clearGraphicMediaDescriptorCache();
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
    <AuthShell title={t("login.submit_login")}>
      <form onSubmit={onSubmit} className="flex flex-col gap-4">
        <Field label={t("login.email_label")} htmlFor="email">
          <Input
            id="email"
            type="email"
            required
            autoComplete="email"
            placeholder={t("login.email")}
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
        </Field>
        <PasswordInput
          id="password"
          label={t("login.password_label")}
          hint={t("login.password_hint")}
          placeholder={t("login.password")}
          value={password}
          onChange={(e: ChangeEvent<HTMLInputElement>) => setPassword(e.target.value)}
          autoComplete="current-password"
        />
        {error && (
          <p role="alert" className="text-sm text-danger">
            {error}
          </p>
        )}
        <Button type="submit" loading={mutation.isPending} className="w-full">
          {t("login.submit_login")}
        </Button>
      </form>
      <div className="mt-4 flex flex-col gap-2 text-sm">
        <Link href="/register" className="text-primary underline underline-offset-2 hover:text-primary-hover">
          {t("login.to_register")}
        </Link>
        <Link href="/play" className="text-primary underline underline-offset-2 hover:text-primary-hover">
          {t("login.participate_only")}
        </Link>
        <Link href="/" className="text-ink-muted underline underline-offset-2 hover:text-ink">
          {t("login.back_home")}
        </Link>
      </div>
    </AuthShell>
  );
}

"use client";

import Link from "next/link";

import { useRouter } from "next/navigation";

import { useState, type ChangeEvent, type SyntheticEvent } from "react";
import { AuthShell } from "@/components/auth/auth-shell";
import { PasswordInput } from "@/components/auth/password-input";
import { trpc } from "@/lib/trpc";
import { clearGraphicMediaDescriptorCache } from "@/components/content-graphic/media-resolver";

import { t } from "@slide-solution/shared";
import { Button, Field, Input, useLocale } from "@slide-solution/ui";

// Dedicated registration page (spec §5): creates the account in the DB and,
// on success, is automatically logged in (the register mutation sets the
// session cookie) and sent to the profile page. Same form conventions as
// /login: permanent labels, show/hide password, min-8 hint, inline error,
// loading state; placeholders unchanged for existing tests.
export default function RegisterPage() {
  useLocale();
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);

  const mutation = trpc.auth.register.useMutation({
    onSuccess: () => {
      clearGraphicMediaDescriptorCache();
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
    <AuthShell title={t("register.submit")}>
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
          autoComplete="new-password"
        />
        {error && (
          <p role="alert" className="text-sm text-danger">
            {error}
          </p>
        )}
        <Button type="submit" loading={mutation.isPending} className="w-full">
          {t("register.submit")}
        </Button>
      </form>
      <div className="mt-4 flex flex-col gap-2 text-sm">
        <Link href="/login" className="text-primary underline underline-offset-2 hover:text-primary-hover">
          {t("register.to_login")}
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

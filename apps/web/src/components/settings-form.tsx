"use client";

import { useState, type SyntheticEvent } from "react";

import { t } from "@slide-solution/shared";
import { trpc } from "@/lib/trpc";
import { Button, Card, Field, Input, useLocale } from "@slide-solution/ui";

// Settings form: optional display name (max 40, clearable) and password
// change (current + new + confirm). Server errors are mapped to localized
// messages by their TRPC code/content; validation rules match registration.

export function SettingsForm({ initialDisplayName }: { initialDisplayName: string }) {
  useLocale();
  const [displayName, setDisplayName] = useState(initialDisplayName);
  const [nameMsg, setNameMsg] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [pwMsg, setPwMsg] = useState<{ kind: "ok" | "error"; text: string } | null>(null);

  const setName = trpc.auth.setDisplayName.useMutation({
    onSuccess: () => setNameMsg({ kind: "ok", text: t("settings.saved") }),
    onError: (e) => setNameMsg({ kind: "error", text: e.message }),
  });
  const changePw = trpc.auth.changePassword.useMutation({
    onSuccess: () => {
      setPwMsg({ kind: "ok", text: t("settings.password_changed") });
      setCurrent("");
      setNext("");
      setConfirm("");
    },
    onError: (e) => {
      if (e.data?.code === "TOO_MANY_REQUESTS") {
        setPwMsg({ kind: "error", text: t("settings.too_many") });
      } else if (e.message.includes("match")) {
        setPwMsg({ kind: "error", text: t("settings.mismatch") });
      } else {
        setPwMsg({ kind: "error", text: t("settings.wrong_current") });
      }
    },
  });

  const onSaveName = (e: SyntheticEvent) => {
    e.preventDefault();
    setNameMsg(null);
    setName.mutate({ displayName: displayName.trim() ? displayName.trim() : null });
  };

  const onChangePw = (e: SyntheticEvent) => {
    e.preventDefault();
    setPwMsg(null);
    if (next.length < 8) return; // same min as registration; button stays enabled, server enforces
    if (next !== confirm) {
      setPwMsg({ kind: "error", text: t("settings.mismatch") });
      return;
    }
    changePw.mutate({ currentPassword: current, newPassword: next, confirmPassword: confirm });
  };

  return (
    <div className="mt-6 flex flex-col gap-6">
      <Card>
        <form onSubmit={onSaveName} className="flex flex-col gap-3">
          <Field label={t("settings.display_name")} htmlFor="display-name" hint={t("settings.display_name_hint")}>
            <Input
              id="display-name"
              value={displayName}
              maxLength={40}
              onChange={(e) => setDisplayName(e.target.value)}
              autoComplete="off"
            />
          </Field>
          <div className="flex items-center gap-3">
            <Button type="submit" loading={setName.isPending} disabled={setName.isPending}>
              {t("settings.save")}
            </Button>
            {nameMsg && (
              <p role={nameMsg.kind === "error" ? "alert" : undefined} className={nameMsg.kind === "error" ? "text-sm text-danger" : "text-sm text-success"}>
                {nameMsg.text}
              </p>
            )}
          </div>
        </form>
      </Card>

      <Card>
        <form onSubmit={onChangePw} className="flex flex-col gap-3">
          <h2 className="text-lg font-semibold">{t("settings.password_section")}</h2>
          <Field label={t("settings.current_password")} htmlFor="current-password">
            <Input
              id="current-password"
              type="password"
              value={current}
              onChange={(e) => setCurrent(e.target.value)}
              autoComplete="current-password"
            />
          </Field>
          <Field label={t("settings.new_password")} htmlFor="new-password">
            <Input
              id="new-password"
              type="password"
              value={next}
              minLength={8}
              maxLength={128}
              onChange={(e) => setNext(e.target.value)}
              autoComplete="new-password"
            />
          </Field>
          <Field label={t("settings.confirm_password")} htmlFor="confirm-password">
            <Input
              id="confirm-password"
              type="password"
              value={confirm}
              minLength={8}
              maxLength={128}
              onChange={(e) => setConfirm(e.target.value)}
              autoComplete="new-password"
            />
          </Field>
          <div className="flex items-center gap-3">
            <Button
              type="submit"
              loading={changePw.isPending}
              disabled={changePw.isPending || !current || next.length < 8 || !confirm}
            >
              {t("settings.save")}
            </Button>
            {pwMsg && (
              <p role={pwMsg.kind === "error" ? "alert" : undefined} className={pwMsg.kind === "error" ? "text-sm text-danger" : "text-sm text-success"}>
                {pwMsg.text}
              </p>
            )}
          </div>
        </form>
      </Card>
    </div>
  );
}

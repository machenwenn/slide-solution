"use client";

import { useRouter } from "next/navigation";

import { useState, type SyntheticEvent } from "react";

import { isValidPin, t } from "@slide-solution/shared";
import { Button, Card, Field, Input, useLocale } from "@slide-solution/ui";

// Quick-join card on the home page (spec §4): type the 6-digit PIN shown on
// the big screen and go straight to /play with it. No account needed. The
// placeholder and Join label reuse the play.* keys so existing flows and
// tests keep working.
export function HomeJoinCard() {
  useLocale();
  const router = useRouter();
  const [pin, setPin] = useState("");
  const trimmed = pin.trim();
  const valid = isValidPin(trimmed);

  const onSubmit = (e: SyntheticEvent) => {
    e.preventDefault();
    if (!valid) return;
    router.push(`/play?pin=${trimmed}`);
  };

  return (
    <Card raised className="w-full max-w-sm">
      <form onSubmit={onSubmit} className="flex flex-col gap-3">
        <Field label={t("play.join_title")} htmlFor="home-pin" hint={t("home.join_hint")}>
          <Input
            id="home-pin"
            inputMode="numeric"
            autoComplete="off"
            maxLength={6}
            placeholder={t("play.pin_placeholder")}
            value={pin}
            onChange={(e) => setPin(e.target.value.replace(/\D/g, ""))}
          />
        </Field>
        <Button type="submit" disabled={!valid} className="w-full">
          {t("play.join")}
        </Button>
      </form>
    </Card>
  );
}

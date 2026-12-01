"use client";

import { t } from "@slide-solution/shared";

import { useRouter } from "next/navigation";
import { trpc } from "@/lib/trpc";
import { useLocale } from "@slide-solution/ui";

export function LogoutButton() {
  useLocale();
  const router = useRouter();
  const logout = trpc.auth.logout.useMutation({
    onSuccess: () => {
      router.push("/login");
      router.refresh();
    },
  });
  return (
    <button
      type="button"
      onClick={() => logout.mutate()}
      disabled={logout.isPending}
      className="rounded border px-3 py-1 text-sm disabled:opacity-50"
    >
      {t("home.sign_out")}
    </button>
  );
}

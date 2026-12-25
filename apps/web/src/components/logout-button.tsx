"use client";

import { t } from "@slide-solution/shared";

import { useRouter } from "next/navigation";
import { trpc } from "@/lib/trpc";
import { clearGraphicMediaDescriptorCache } from "@/components/content-graphic/media-resolver";
import { useLocale } from "@slide-solution/ui";

export function LogoutButton() {
  useLocale();
  const router = useRouter();
  const logout = trpc.auth.logout.useMutation({
    onSuccess: () => {
      clearGraphicMediaDescriptorCache();
      router.push("/login");
      router.refresh();
    },
  });
  return (
    <button
      type="button"
      onClick={() => logout.mutate()}
      disabled={logout.isPending}
      className="rounded-control border border-line-strong px-3 py-1 text-sm text-ink transition-colors duration-fast hover:bg-surface-muted disabled:opacity-50"
    >
      {t("home.sign_out")}
    </button>
  );
}

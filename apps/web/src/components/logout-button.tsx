"use client";

import { t } from "@slide-solution/shared";

import { useRouter } from "next/navigation";
import { trpc } from "@/lib/trpc";
import { clearGraphicMediaDescriptorCache } from "@/components/content-graphic/media-resolver";
import { Button, useLocale } from "@slide-solution/ui";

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
    <Button
      type="button"
      variant="outline"
      size="sm"
      onClick={() => logout.mutate()}
      disabled={logout.isPending}
    >
      {t("home.sign_out")}
    </Button>
  );
}

import { redirect } from "next/navigation";

import { t } from "@slide-solution/shared";
import { SettingsForm } from "@/components/settings-form";
import { SiteFooter } from "@/components/site-footer";
import { UserHeader } from "@/components/user-header";
import { getSessionUser } from "@/server/session";

export const dynamic = "force-dynamic";

export const metadata = { title: t("settings.title") };

// Settings page: optional display name + password change. Auth-guarded.
export default async function SettingsPage() {
  const user = await getSessionUser();
  if (!user) redirect("/login");
  return (
    <>
      <UserHeader />
      <main className="min-h-screen bg-canvas text-ink">
        <div className="mx-auto max-w-xl px-4 py-8 sm:px-8">
          <h1 className="text-3xl font-bold">{t("settings.title")}</h1>
          <p className="mt-1 text-ink-muted">{user.email}</p>
          <SettingsForm initialDisplayName={user.displayName ?? ""} />
        </div>
      </main>
      <SiteFooter />
    </>
  );
}

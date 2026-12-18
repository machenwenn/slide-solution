import Link from "next/link";
import { FloatingLocaleSwitcher } from "@/components/floating-locale-switcher";
import { LogoutButton } from "@/components/logout-button";
import { getSessionUser } from "@/server/session";

import { t, APP_NAME } from "@slide-solution/shared";

export const dynamic = "force-dynamic";

export default async function HomePage() {
  const user = await getSessionUser();
  return (
    <main className="mx-auto max-w-2xl p-4 sm:p-8">
      <FloatingLocaleSwitcher />
      <h1 className="text-2xl font-bold">{APP_NAME}</h1>
      {user ? (
        <div className="mt-4">
          <p className="text-gray-300">{t("home.signed_in", { email: user.email })}</p>
          <div className="mt-2 flex gap-2">
            <Link
              href="/decks"
              className="rounded bg-gray-100 px-3 py-1 text-gray-900"
            >
              {t("home.my_decks")}
            </Link>
            <Link
              href="/profile"
              className="rounded border px-3 py-1"
            >
              {t("home.profile")}
            </Link>
            <LogoutButton />
          </div>
        </div>
      ) : (
        <p className="mt-4 text-gray-400">
          <Link href="/login" className="underline">
            {t("home.sign_in")}
          </Link>{" "}
          {t("home.sign_in_hint")}{" "}
          <Link href="/register" className="underline">
            {t("home.register")}
          </Link>
        </p>
      )}
    </main>
  );
}

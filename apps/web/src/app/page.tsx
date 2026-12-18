import Link from "next/link";

import { FloatingLocaleSwitcher } from "@/components/floating-locale-switcher";

import { UserHeader } from "@/components/user-header";

import { getSessionUser } from "@/server/session";

import { t, APP_NAME } from "@slide-solution/shared";

export const dynamic = "force-dynamic";

export default async function HomePage() {
  const user = await getSessionUser();
  return (
    <>
      {/* Auth page when signed in: shared header (language, name, sign out);
          anonymous visitors keep the floating language picker. */}
      {user ? <UserHeader /> : <FloatingLocaleSwitcher />}
      <main className="mx-auto max-w-2xl p-4 sm:p-8">
        <h1 className="text-2xl font-bold">{APP_NAME}</h1>
        {user ? (
          <div className="mt-4 flex gap-2">
            <Link
              href="/decks"
              className="rounded bg-gray-100 px-3 py-1 text-gray-900"
            >
              {t("home.my_decks")}
            </Link>
            <Link href="/profile" className="rounded border px-3 py-1">
              {t("home.profile")}
            </Link>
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
    </>
  );
}

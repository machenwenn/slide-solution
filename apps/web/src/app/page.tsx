import Link from "next/link";
import { LogoutButton } from "@/components/logout-button";
import { getSessionUser } from "@/server/session";

import { APP_NAME } from "@slide-solution/shared";

export const dynamic = "force-dynamic";

export default async function HomePage() {
  const user = await getSessionUser();
  return (
    <main className="mx-auto max-w-2xl p-8">
      <h1 className="text-2xl font-bold">{APP_NAME}</h1>
      {user ? (
        <div className="mt-4">
          <p className="text-gray-700">Signed in as {user.email}</p>
          <div className="mt-2 flex gap-2">
            <Link
              href="/decks"
              className="rounded bg-gray-900 px-3 py-1 text-white"
            >
              My decks
            </Link>
            <LogoutButton />
          </div>
        </div>
      ) : (
        <p className="mt-4 text-gray-600">
          <Link href="/login" className="underline">
            Sign in
          </Link>{" "}
          to manage your decks.
        </p>
      )}
    </main>
  );
}

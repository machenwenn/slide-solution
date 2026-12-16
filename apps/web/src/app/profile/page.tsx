import Link from "next/link";

import { redirect } from "next/navigation";

import { LogoutButton } from "@/components/logout-button";

import { prisma } from "@/server/db";

import { getSessionUser } from "@/server/session";

import { t, tPlural } from "@slide-solution/shared";

export const dynamic = "force-dynamic";

// Account page: email, shortcuts (decks, logout) and the history of sessions
// launched from this account — PIN + participant count per session. Host
// pages of ended sessions stay reachable for ENDED_SESSION_GRACE_MS (10 min)
// after the end, then 404 (see server/active-session.ts).
export default async function ProfilePage() {
  const user = await getSessionUser();
  if (!user) redirect("/login");
  const sessions = await prisma.gameSession.findMany({
    where: { hostId: user.id },
    orderBy: { createdAt: "desc" },
    include: { _count: { select: { participants: true } } },
  });
  return (
    <main className="mx-auto max-w-2xl p-4 sm:p-8">
      <h1 className="text-2xl font-bold">{t("profile.title")}</h1>
      <p className="mt-2 text-gray-300">{t("profile.email", { email: user.email })}</p>
      <div className="mt-2 flex gap-2">
        <Link href="/decks" className="rounded bg-gray-100 px-3 py-1 text-gray-900">
          {t("profile.my_decks")}
        </Link>
        <LogoutButton />
      </div>
      <h2 className="mt-8 text-lg font-semibold">{t("profile.sessions_title")}</h2>
      <ul className="mt-2 flex flex-col gap-2">
        {sessions.length === 0 && (
          <li className="text-gray-400">{t("profile.sessions_empty")}</li>
        )}
        {sessions.map((s) => (
          <li
            key={s.id}
            className="flex items-center justify-between rounded border p-3"
          >
            <span>
              <span className="font-mono">{s.pin}</span>{" "}
              <span className="text-sm text-gray-400">
                {tPlural("profile.session_players", s._count.participants)} —{" "}
                {s.status} — {s.createdAt.toISOString().slice(0, 10)}
              </span>
            </span>
          </li>
        ))}
      </ul>
      <p className="mt-8 text-sm text-gray-400">
        <Link href="/" className="underline">
          {t("login.back_home")}
        </Link>
      </p>
    </main>
  );
}

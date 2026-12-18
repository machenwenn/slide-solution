import Link from "next/link";

import { redirect } from "next/navigation";

import { UserHeader } from "@/components/user-header";

import { prisma } from "@/server/db";

import { getSessionUser } from "@/server/session";

import {
  REACTION_EMOJI,
  REACTION_TYPES,
  t,
  tPlural,
  type ReactionType,
} from "@slide-solution/shared";

export const dynamic = "force-dynamic";

// Account page: header (language, email, sign out), shortcuts, and the
// history of sessions launched from this account — PIN, participant count and
// per-emoji reaction totals per session. Host pages of ended sessions stay
// reachable for ENDED_SESSION_GRACE_MS (10 min) after the end, then 404 (see
// server/active-session.ts).

export default async function ProfilePage() {
  const user = await getSessionUser();
  if (!user) redirect("/login");
  const sessions = await prisma.gameSession.findMany({
    where: { hostId: user.id },
    orderBy: { createdAt: "desc" },
    include: { _count: { select: { participants: true } } },
  });
  const reactionRows = await prisma.reaction.groupBy({
    by: ["sessionId", "type"],
    where: { session: { hostId: user.id } },
    _count: { _all: true },
  });
  const reactionsBySession = new Map<string, Partial<Record<ReactionType, number>>>();
  for (const row of reactionRows) {
    const counts = reactionsBySession.get(row.sessionId) ?? {};
    counts[row.type as ReactionType] = row._count._all;
    reactionsBySession.set(row.sessionId, counts);
  }
  return (
    <>
      <UserHeader />
      <main className="mx-auto max-w-2xl p-4 sm:p-8">
        <h1 className="text-2xl font-bold">{t("profile.title")}</h1>
        <p className="mt-2 text-gray-300">{t("profile.email", { email: user.email })}</p>
        <div className="mt-2 flex gap-2">
          <Link href="/decks" className="rounded bg-gray-100 px-3 py-1 text-gray-900">
            {t("profile.my_decks")}
          </Link>
        </div>
        <h2 className="mt-8 text-lg font-semibold">{t("profile.sessions_title")}</h2>
        <ul className="mt-2 flex flex-col gap-2">
          {sessions.length === 0 && (
            <li className="text-gray-400">{t("profile.sessions_empty")}</li>
          )}
          {sessions.map((s) => {
            const counts = reactionsBySession.get(s.id);
            return (
              <li
                key={s.id}
                className="flex items-center justify-between gap-3 rounded border p-3"
              >
                <span>
                  <span className="font-mono">{s.pin}</span>{" "}
                  <span className="text-sm text-gray-400">
                    {tPlural("profile.session_players", s._count.participants)} —{" "}
                    {s.status} — {s.createdAt.toISOString().slice(0, 10)}
                  </span>
                </span>
                <span
                  className="shrink-0 text-sm"
                  aria-label={t("profile.reactions")}
                  title={t("profile.reactions")}
                >
                  {REACTION_TYPES.map((rt) => `${REACTION_EMOJI[rt]} ${counts?.[rt] ?? 0}`).join("  ")}
                </span>
              </li>
            );
          })}
        </ul>
        <p className="mt-8 text-sm text-gray-400">
          <Link href="/" className="underline">
            {t("login.back_home")}
          </Link>
        </p>
      </main>
    </>
  );
}

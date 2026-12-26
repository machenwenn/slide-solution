import Link from "next/link";

import { redirect } from "next/navigation";

import {
  REACTION_EMOJI,
  REACTION_TYPES,
  t,
  tPlural,
  type ReactionType,
} from "@slide-solution/shared";
import { Badge, Card, Panel } from "@slide-solution/ui";

import { ProfileExportButton } from "@/components/profile-export-button";
import { SiteFooter } from "@/components/site-footer";
import { UserHeader } from "@/components/user-header";

import { prisma } from "@/server/db";
import { getSessionUser } from "@/server/session";

export const dynamic = "force-dynamic";

// Profile page (spec §16): two visually distinct sections — "My account"
// (avatar initials, email, shortcuts) and "My past sessions" (history table
// on desktop, cards on mobile). Each session row shows the deck title as
// snapshotted at launch (deckTitle survives deck deletion/rename), PIN,
// date, status, participant count, reaction totals and a CSV export (the
// exportCsv query is host-only, so it only works for the owner).
// Host pages of ended sessions stay reachable for ENDED_SESSION_GRACE_MS
// (10 min) after the end, then 404 (see server/active-session.ts).

const STATUS_TONE: Record<string, "warning" | "success" | "neutral"> = {
  lobby: "warning",
  running: "success",
  ended: "neutral",
};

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
  const initials = user.email.slice(0, 2).toUpperCase();

  return (
    <>
      <UserHeader />
      <main className="min-h-screen bg-canvas text-ink">
        <div className="mx-auto max-w-4xl px-4 py-8 sm:px-8">
          <h1 className="text-3xl font-bold">{t("profile.title")}</h1>
          <div className="mt-6 grid gap-6 lg:grid-cols-[280px_1fr]">
            <section aria-labelledby="profile-account">
              <Card className="flex flex-col gap-4">
                <h2 id="profile-account" className="text-lg font-semibold">
                  {t("profile.account_title")}
                </h2>
                <div className="flex items-center gap-3">
                  <span
                    aria-hidden="true"
                    className="flex h-12 w-12 shrink-0 items-center justify-center rounded-pill bg-primary-soft text-lg font-bold text-primary"
                  >
                    {initials}
                  </span>
                  <p className="break-all text-sm text-ink-muted">
                    {t("profile.email", { email: user.email })}
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Link
                    href="/presentations"
                    className="inline-flex h-9 items-center rounded-pill border border-primary px-3 text-sm font-semibold text-primary transition-colors duration-fast hover:bg-primary-soft"
                  >
                    {t("profile.my_decks")}
                  </Link>
                  <Link
                    href="/settings"
                    className="inline-flex h-9 items-center rounded-pill border border-line-strong px-3 text-sm font-semibold text-ink transition-colors duration-fast hover:bg-surface-muted"
                  >
                    {t("settings.title")}
                  </Link>
                </div>
              </Card>
            </section>
            <section aria-labelledby="profile-history">
              <h2 id="profile-history" className="text-lg font-semibold">
                {t("profile.sessions_title")}
              </h2>
              {sessions.length === 0 ? (
                <Panel className="mt-4">
                  <p className="text-ink-muted">{t("profile.sessions_empty")}</p>
                </Panel>
              ) : (
                <>
                  {/* Desktop: table */}
                  <div className="mt-4 hidden overflow-x-auto md:block">
                    <table className="w-full border-collapse text-left text-sm">
                      <thead>
                        <tr className="border-b border-line-strong text-ink-muted">
                          <th scope="col" className="px-3 py-2 font-medium">{t("profile.col_deck")}</th>
                          <th scope="col" className="px-3 py-2 font-medium">{t("profile.col_pin")}</th>
                          <th scope="col" className="px-3 py-2 font-medium">{t("profile.col_date")}</th>
                          <th scope="col" className="px-3 py-2 font-medium">{t("profile.col_status")}</th>
                          <th scope="col" className="px-3 py-2 font-medium">{t("profile.col_players")}</th>
                          <th scope="col" className="px-3 py-2 font-medium">{t("profile.reactions")}</th>
                          <th scope="col" className="px-3 py-2" />
                        </tr>
                      </thead>
                      <tbody>
                        {sessions.map((s) => {
                          const counts = reactionsBySession.get(s.id);
                          return (
                            <tr key={s.id} className="border-b border-line">
                              <td className="max-w-48 truncate px-3 py-2 font-medium" title={s.deckTitle || undefined}>
                                {s.deckTitle || "—"}
                              </td>
                              <td className="px-3 py-2 font-mono">{s.pin}</td>
                              <td className="px-3 py-2 text-ink-muted">{s.createdAt.toISOString().slice(0, 10)}</td>
                              <td className="px-3 py-2">
                                <Badge tone={STATUS_TONE[s.status] ?? "neutral"}>
                                  {t(`profile.status_${s.status}`)}
                                </Badge>
                              </td>
                              <td className="px-3 py-2 text-ink-muted">
                                {tPlural("profile.session_players", s._count.participants)}
                              </td>
                              <td
                                className="px-3 py-2 text-ink-muted"
                                aria-label={t("profile.reactions")}
                                title={t("profile.reactions")}
                              >
                                {REACTION_TYPES.map((rt) => `${REACTION_EMOJI[rt]} ${counts?.[rt] ?? 0}`).join("  ")}
                              </td>
                              <td className="px-3 py-2 text-right">
                                <ProfileExportButton sessionId={s.id} />
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                  {/* Mobile: cards */}
                  <ul className="mt-4 flex flex-col gap-3 md:hidden">
                    {sessions.map((s) => {
                      const counts = reactionsBySession.get(s.id);
                      return (
                        <li key={s.id}>
                          <Card className="flex flex-col gap-2 text-sm">
                            <div className="flex items-center justify-between gap-2">
                              <span className="truncate font-medium">{s.deckTitle || "—"}</span>
                              <Badge tone={STATUS_TONE[s.status] ?? "neutral"}>
                                {t(`profile.status_${s.status}`)}
                              </Badge>
                            </div>
                            <div className="flex flex-wrap gap-x-3 gap-y-1 text-ink-muted">
                              <span className="font-mono">{s.pin}</span>
                              <span>{s.createdAt.toISOString().slice(0, 10)}</span>
                              <span>{tPlural("profile.session_players", s._count.participants)}</span>
                            </div>
                            <div className="flex items-center justify-between gap-2">
                              <span aria-label={t("profile.reactions")} title={t("profile.reactions")}>
                                {REACTION_TYPES.map((rt) => `${REACTION_EMOJI[rt]} ${counts?.[rt] ?? 0}`).join("  ")}
                              </span>
                              <ProfileExportButton sessionId={s.id} />
                            </div>
                          </Card>
                        </li>
                      );
                    })}
                  </ul>
                </>
              )}
            </section>
          </div>
        </div>
      </main>
      <SiteFooter />
    </>
  );
}

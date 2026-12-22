import { t, tPlural } from "@slide-solution/shared";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Badge, Card, Panel } from "@slide-solution/ui";
import { DeleteDeckButton, NewDeckButton } from "@/components/new-deck-button";
import { SiteFooter } from "@/components/site-footer";
import { UserHeader } from "@/components/user-header";
import { prisma } from "@/server/db";
import { getSessionUser } from "@/server/session";

export const dynamic = "force-dynamic";

// Decks library: workspace view — light canvas, card grid (1/2/3 columns by
// breakpoint), one card per deck with title link, slide-count badge, last
// update date and a delete action. See DESIGN.md §1 (workspace environment).
export default async function DecksPage() {
  const user = await getSessionUser();
  if (!user) redirect("/login");
  const decks = await prisma.deck.findMany({
    where: { ownerId: user.id },
    orderBy: { createdAt: "desc" },
    include: { _count: { select: { slides: true } } },
  });
  return (
    <>
      <UserHeader />
      <main className="min-h-screen bg-canvas text-ink">
        <div className="mx-auto max-w-6xl px-4 py-8 sm:px-8">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <h1 className="text-3xl font-bold">{t("decks.title")}</h1>
            <NewDeckButton existingCount={decks.length} />
          </div>
          {decks.length === 0 ? (
            <Panel className="mt-8 text-center">
              <p className="text-ink-muted">{t("decks.empty")}</p>
            </Panel>
          ) : (
            <ul className="mt-6 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {decks.map((deck) => (
                <li key={deck.id}>
                  <Card className="flex h-full flex-col gap-3 transition-shadow duration-normal hover:shadow-raised">
                    <Link
                      href={`/presentations/${deck.id}`}
                      aria-label={`${t("decks.open")} “${deck.title}”`}
                      className="text-lg font-semibold text-ink transition-colors duration-fast hover:text-primary"
                    >
                      {deck.title}
                    </Link>
                    <div className="mt-auto flex items-center justify-between gap-2">
                      <Badge tone="primary">
                        {tPlural("decks.slides_count", deck._count.slides)}
                      </Badge>
                      <span className="text-sm text-ink-muted">
                        {t("decks.created", {
                          date: deck.createdAt.toISOString().slice(0, 10),
                        })}
                      </span>
                      <DeleteDeckButton id={deck.id} title={deck.title} />
                    </div>
                  </Card>
                </li>
              ))}
            </ul>
          )}
        </div>
      </main>
      <SiteFooter />
    </>
  );
}

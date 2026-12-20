import { t, tPlural } from "@slide-solution/shared";
import Link from "next/link";
import { redirect } from "next/navigation";
import { DeleteDeckButton, NewDeckButton } from "@/components/new-deck-button";
import { UserHeader } from "@/components/user-header";
import { prisma } from "@/server/db";
import { getSessionUser } from "@/server/session";

export const dynamic = "force-dynamic";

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
      <main className="mx-auto max-w-2xl p-4 sm:p-8">
        <h1 className="text-2xl font-bold">{t("decks.title")}</h1>
        <div className="mt-4">
          <NewDeckButton />
        </div>
        <ul className="mt-4 flex flex-col gap-2">
          {decks.length === 0 && (
            <li className="text-gray-400">{t("decks.empty")}</li>
          )}
          {decks.map((deck) => (
            <li
              key={deck.id}
              className="flex items-center justify-between rounded border p-3"
            >
              <Link href={`/decks/${deck.id}`} className="underline">
                {deck.title}
              </Link>
              <span className="text-sm text-gray-400">
                {tPlural("decks.slides_count", deck._count.slides)}
              </span>
              <DeleteDeckButton id={deck.id} title={deck.title} />
            </li>
          ))}
        </ul>
      </main>
    </>
  );
}

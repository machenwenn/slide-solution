import type { Metadata } from "next";

import { APP_NAME } from "@slide-solution/shared";
import { prisma } from "@/server/db";
import { getSessionUser } from "@/server/session";

import DeckEditor from "./deck-editor";

export const dynamic = "force-dynamic";

// Tab title: presentation name + brand; the client editor keeps it in sync
// after a confirmed rename.
export async function generateMetadata({
  params,
}: {
  params: Promise<{ id: string }>;
}): Promise<Metadata> {
  const { id } = await params;
  const user = await getSessionUser();
  if (!user) return { title: APP_NAME };
  const deck = await prisma.deck.findFirst({
    where: { id, ownerId: user.id },
    select: { title: true },
  });
  return { title: deck ? `${deck.title} · ${APP_NAME}` : APP_NAME };
}

// Server wrapper: keeps the session check server-side and hands the host
// identity to the client editor, which owns the dedicated header (back,
// title, save status, Present) for this route only.
export default async function DeckEditorPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ slideId?: string }>;
}) {
  const { id } = await params;
  const { slideId } = await searchParams;
  const user = await getSessionUser();
  const userLabel = user?.displayName?.trim() || user?.email || "";
  return <DeckEditor id={id} userLabel={userLabel} initialSlideId={slideId} />;
}

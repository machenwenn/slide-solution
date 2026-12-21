import Link from "next/link";

import { StartLiveButton } from "@/components/start-live-button";
import { UserHeader } from "@/components/user-header";

import { t } from "@slide-solution/shared";

import DeckEditor from "./deck-editor";

export const dynamic = "force-dynamic";

function BackToDecksButton() {
  return (
    <Link
      href="/decks"
      aria-label={t("decks.back")}
      title={t("decks.back")}
      className="flex items-center rounded-control border border-line-strong px-2 py-1 text-ink transition-colors duration-fast hover:bg-surface-muted"
    >
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth={2}
        strokeLinecap="round"
        strokeLinejoin="round"
        className="h-4 w-4"
        aria-hidden="true"
      >
        <path d="M19 12H5" />
        <path d="M12 19l-7-7 7-7" />
      </svg>
    </Link>
  );
}

// Server wrapper: owns the header (back arrow on the left, start-live action
// on the right) and renders the client editor below it.
export default async function DeckEditorPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  return (
    <>
      <UserHeader
        leading={<BackToDecksButton />}
        actions={<StartLiveButton deckId={id} />}
      />
      <DeckEditor id={id} />
    </>
  );
}

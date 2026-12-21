"use client";

import { t } from "@slide-solution/shared";

import { SlideEditorFrame } from "./editor";

import type { SlideComponents, SlideEditorProps, SlideViewProps } from "./types";

// Leaderboard slide: displays the ranking only. No player input, no timer, no
// editable title — the engine emits the LEADERBOARD event as soon as this
// slide becomes current, and a leaderboard slide is auto-inserted right after
// every quiz slide in the deck panel (freely deletable / addable).

function LeaderboardEditor({ slide }: SlideEditorProps) {
  return (
    <SlideEditorFrame slide={slide}>
      <p className="text-sm text-ink-muted">{t("editor.leaderboard_note")}</p>
    </SlideEditorFrame>
  );
}

function LeaderboardTable({ leaderboard, compact = false }: { leaderboard: SlideViewProps["leaderboard"]; compact?: boolean }) {
  if (!leaderboard || leaderboard.entries.length === 0) {
    return <p className="mt-6 text-xl text-gray-400">{t("leaderboard.empty")}</p>;
  }
  return (
    <ol className={`mt-6 flex w-full flex-col gap-2 ${compact ? "max-w-md" : "max-w-xl"}`}>
      {leaderboard.entries.map((e) => (
        <li
          key={e.participantId}
          className={`flex justify-between rounded border px-4 py-2 ${compact ? "text-sm" : "text-xl"}`}
        >
          <span>
            {e.rank}. {e.displayName}
          </span>
          <span data-testid="leaderboard-score" className="font-mono">{e.score}</span>
        </li>
      ))}
    </ol>
  );
}

function LeaderboardProjector({ slide, leaderboard }: SlideViewProps) {
  return (
    <>
      <h1 className="text-3xl font-bold sm:text-5xl">{slide.title || t("s.leaderboard")}</h1>
      <LeaderboardTable leaderboard={leaderboard} />
    </>
  );
}

function LeaderboardPlayer({ slide, leaderboard }: SlideViewProps) {
  return (
    <div className="mt-6">
      <h1 className="text-xl font-bold text-ink">{slide.title || t("s.leaderboard")}</h1>
      <LeaderboardTable leaderboard={leaderboard} compact />
    </div>
  );
}

function LeaderboardHost({ leaderboard }: SlideViewProps) {
  return (
    <div className="mt-3">
      <LeaderboardTable leaderboard={leaderboard} compact />
    </div>
  );
}

export const leaderboardSlide: SlideComponents = {
  editor: LeaderboardEditor,
  projector: LeaderboardProjector,
  player: LeaderboardPlayer,
  host: LeaderboardHost,
};

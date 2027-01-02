"use client";

import { slideHeadingTitle, t, type LeaderboardEntry } from "@slide-solution/shared";

import { AnimatedList, CountUp } from "@/components/reactbits";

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
    return <p className="mt-6 text-xl text-ink-muted">{t("leaderboard.empty")}</p>;
  }
  return (
    <ol className={`mt-6 flex w-full flex-col gap-2 ${compact ? "max-w-md" : "max-w-xl"}`}>
      {leaderboard.entries.map((e) => (
        <li
          key={e.participantId}
          className={`flex justify-between rounded-control border border-line bg-surface px-4 py-2 ${compact ? "text-sm" : "text-xl"}`}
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

// Projector-only animated ranking: top 3 on a podium (2nd / 1st / 3rd), the
// remaining ranks as a staggered list. Scores count up. The player and host
// keep the plain LeaderboardTable above (with its data-testid) — the player UI
// stays light, animations are stage-only.
const PODIUM_HEIGHTS = ["h-40", "h-28", "h-20"]; // rank 1, 2, 3

function PodiumColumn({ entry }: { entry: LeaderboardEntry }) {
  const height = PODIUM_HEIGHTS[entry.rank - 1] ?? "h-20";
  return (
    <div className="flex w-40 flex-col items-center gap-2">
      <span className="max-w-full truncate text-xl font-semibold text-ink">{entry.displayName}</span>
      <span data-testid="leaderboard-score" className="font-mono text-2xl text-ink">
        <CountUp to={entry.score} duration={1.2} />
      </span>
      <div
        className={`w-full ${height} rounded-t-card border border-line bg-surface`}
        aria-hidden="true"
      />
      <span className="text-3xl" role="img" aria-label={`rank ${entry.rank}`}>
        {["\u{1F947}", "\u{1F948}", "\u{1F949}"][entry.rank - 1] ?? entry.rank}
      </span>
    </div>
  );
}

function LeaderboardProjector({ slide, leaderboard }: SlideViewProps) {
  const entries = leaderboard?.entries ?? [];
  const top3 = entries.slice(0, 3);
  const rest = entries.slice(3);
  // Classic podium display order: 2nd, 1st, 3rd.
  const podium = [top3[1], top3[0], top3[2]].filter(
    (e): e is LeaderboardEntry => Boolean(e),
  );
  return (
    <>
      <h1 className="text-3xl font-bold sm:text-5xl">{slideHeadingTitle(slide.data, t("s.leaderboard"))}</h1>
      {entries.length === 0 ? (
        <p className="mt-6 text-xl text-ink-muted">{t("leaderboard.empty")}</p>
      ) : (
        <>
          <div className="mt-8 flex w-full max-w-2xl items-end justify-center gap-4">
            {podium.map((e) => (
              <PodiumColumn key={e.participantId} entry={e} />
            ))}
          </div>
          {rest.length > 0 && (
            <AnimatedList
              className="mt-8 flex w-full max-w-xl flex-col gap-2"
              items={rest}
              getKey={(e) => e.participantId}
              animation="slide"
              stagger={0.05}
              renderItem={(e) => (
                <div className="flex justify-between rounded-card border border-line bg-surface px-4 py-2 text-xl text-ink">
                  <span>
                    {e.rank}. {e.displayName}
                  </span>
                  <span data-testid="leaderboard-score" className="font-mono">
                    <CountUp to={e.score} duration={1} />
                  </span>
                </div>
              )}
            />
          )}
        </>
      )}
    </>
  );
}

function LeaderboardPlayer({ slide, leaderboard }: SlideViewProps) {
  return (
    <div className="mt-6">
      <h1 className="text-xl font-bold text-ink">{slideHeadingTitle(slide.data, t("s.leaderboard"))}</h1>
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

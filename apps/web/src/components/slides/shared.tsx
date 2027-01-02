"use client";

import { t, type OpenTextAnswerView, type WordCloudEntry } from "@slide-solution/shared";

// Render helpers shared by several slide type components. Class names are
// written out literally (Tailwind scans source files, no dynamic classes).

export function WordCloud({
  entries,
  compact = false,
}: {
  entries: WordCloudEntry[];
  compact?: boolean;
}) {
  const max = Math.max(1, ...entries.map((e) => e.count));
  const wrap = compact
    ? "mt-4 flex flex-wrap items-baseline justify-start gap-2"
    : "mt-8 flex flex-wrap items-baseline justify-center gap-3";
  return (
    <div className={wrap}>
      {entries.map((e) => (
        <span
          key={e.word.toLowerCase()}
          className="rounded-sm border border-line bg-surface px-3 py-1"
          style={{
            fontSize: `${(compact ? 0.9 : 1) + (e.count / max) * (compact ? 1.1 : 2)}rem`,
          }}
        >
          {compact ? `${e.word}×${e.count}` : e.word}
        </span>
      ))}
    </div>
  );
}

export function AnswerWall({
  answers,
  compact = false,
}: {
  answers: OpenTextAnswerView[];
  compact?: boolean;
}) {
  const list = compact
    ? "mt-3 flex flex-col gap-2"
    : "mt-6 flex w-full max-w-2xl flex-col gap-2";
  return (
    <ul className={list}>
      {answers.map((a) => (
        <li
          key={a.id}
          className={`rounded-control border p-3 text-left ${
            compact ? "" : "text-xl"
          } ${a.highlighted ? "border-opt-1-border bg-opt-1-bg" : "border-line bg-surface"}`}
        >
          {compact ? <p>{a.text}</p> : a.text}
          <span className={`mt-1 block text-ink-muted ${compact ? "text-xs" : "text-sm"}`}>
            — {a.displayName}
          </span>
        </li>
      ))}
    </ul>
  );
}

/**
 * Shown in the reveal phase when the results aggregate has not arrived yet
 * (e.g. right after a reconnect): never fall back to the interactive form in
 * reveal — the player must not be able to re-answer or see a re-shuffled list.
 */
export function RevealPending() {
  return <p className="mt-6 text-lg text-ink-muted">{t("play.reveal_pending")}</p>;
}

/**
 * Random display order for drag & drop lists (correctorder, matchpairs).
 * Client-side only and display-only: the submitted payload still refers to
 * the server-masked indexes, so a per-participant shuffle changes what each
 * player SEES, never how answers are checked. Math.random is fine here.
 */
export function shuffleIndexes(length: number): number[] {
  const a = Array.from({ length }, (_, i) => i);
  for (let i = length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j] as number, a[i] as number];
  }
  return a;
}

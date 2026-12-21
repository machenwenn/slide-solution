"use client";

import { t, tPlural } from "@slide-solution/shared";
import { Badge, Card, useLocale } from "@slide-solution/ui";

// Pure HTML/CSS preview of a live quiz question on the home page (spec §4):
// a question, four colored options, a participant counter and a small results
// animation. Light pastel tiles (workspace theme) — the classes stay literal
// so Tailwind generates them. Bars animate once via the .demo-bar keyframe
// (disabled under prefers-reduced-motion, see globals.css).

const OPTIONS: readonly {
  label: string;
  tile: string;
  bar: string;
  width: string;
  correct?: boolean;
}[] = [
  { label: "3", tile: "border-yellow-300 bg-yellow-100 text-yellow-900", bar: "bg-yellow-400", width: "w-[35%]" },
  { label: "4", tile: "border-blue-300 bg-blue-100 text-blue-900", bar: "bg-blue-400", width: "w-[80%]", correct: true },
  { label: "5", tile: "border-green-300 bg-green-100 text-green-900", bar: "bg-green-400", width: "w-[20%]" },
  { label: "6", tile: "border-red-300 bg-red-100 text-red-900", bar: "bg-red-400", width: "w-[10%]" },
];

export function HomeDemo() {
  useLocale(); // subscribe: re-render translated strings on locale change
  return (
    <Card raised className="w-full max-w-md">
      <div className="flex items-center justify-between gap-2">
        <Badge tone="primary">{t("editor.group_quiz")}</Badge>
        <span className="text-sm text-ink-muted">{tPlural("home.demo_players", 12)}</span>
      </div>
      <p className="mt-4 text-xl font-semibold text-ink">{t("home.demo_question")}</p>
      <ul className="mt-4 grid grid-cols-2 gap-2">
        {OPTIONS.map((o) => (
          <li
            key={o.label}
            className={`rounded-control border px-3 py-2 font-semibold ${o.tile}`}
          >
            {o.label}
            {o.correct ? " ✓" : ""}
          </li>
        ))}
      </ul>
      <div className="mt-4 flex flex-col gap-1.5" aria-hidden="true">
        {OPTIONS.map((o) => (
          <div key={o.label} className="h-2 w-full overflow-hidden rounded-pill bg-surface-muted">
            <div className={`demo-bar h-full rounded-pill ${o.bar} ${o.width}`} />
          </div>
        ))}
      </div>
    </Card>
  );
}

import type { ReactNode } from "react";
import type { SlideTypeName } from "@slide-solution/shared";

// Original slide-type icons drawn for this project on a 24x24 grid, rounded
// strokes, currentColor — no icon-library paths copied. Decorative only
// (aria-hidden): every use is paired with a text label.

const ICONS: Record<SlideTypeName, ReactNode> = {
  pickanswer: (
    <>
      <path d="m2.5 5 2 2 4-4M12 5h9M12 12h9M12 19h6" />
      <circle cx="5" cy="12" r="2" />
      <circle cx="5" cy="19" r="2" />
    </>
  ),
  truefalse: <path d="m2 7 3 3 5-6M16 3 8 21m7-7 6 6m0-6-6 6" />,
  correctorder: (
    <path d="M3 5h4M3 12h7M3 19h10M18 4v15m-3.5-3.5L18 19l3.5-3.5" />
  ),
  matchpairs: (
    <>
      <path d="M7 6c5 0 5 12 10 12M7 18q2 0 3-2.5M17 6q-2 0-3 2.5" />
      <circle cx="4.5" cy="6" r="2.5" />
      <circle cx="4.5" cy="18" r="2.5" />
      <circle cx="19.5" cy="6" r="2.5" />
      <circle cx="19.5" cy="18" r="2.5" />
    </>
  ),
  shortanswer: (
    <>
      <rect x="2" y="5.5" width="20" height="13" rx="3" />
      <path d="M6 9h3M7.5 9v6M6 15h3M12 15h5" />
    </>
  ),
  poll: (
    <>
      <path d="M3.5 20.5h17" />
      <path d="M6 20.5V13" />
      <path d="M12 20.5V6.5" />
      <path d="M18 20.5V15" />
    </>
  ),
  wordcloud: (
    <>
      <path d="M6.8 18.5a3.6 3.6 0 0 1-.5-7.16 5.2 5.2 0 0 1 10.1-1.24 3.9 3.9 0 0 1 1.1 8.4z" />
      <path d="M8.6 13.2l1 2.2 1-2.2 1 2.2 1-2.2" />
    </>
  ),
  opentext: (
    <>
      <path d="M3.5 4.5h9a2 2 0 0 1 2 2v3.5a2 2 0 0 1-2 2H8l-3 2.5V12h-1.5a2 2 0 0 1-2-2v-3.5a2 2 0 0 1 2-2z" />
      <path d="M20.5 9.5h-9a2 2 0 0 0-2 2V15a2 2 0 0 0 2 2h1.5v2.5l3-2.5h4.5a2 2 0 0 0 2-2v-3.5a2 2 0 0 0-2-2z" />
    </>
  ),
  content: (
    <>
      <path d="M6.5 3.5h7.5l4.5 4.5v12a1 1 0 0 1-1 1h-11a1 1 0 0 1-1-1v-15.5a1 1 0 0 1 1-1z" />
      <path d="M14 3.5V8h4.5" />
      <path d="M9 12.5h6M9 16h6" />
    </>
  ),
  leaderboard: (
    <>
      <rect x="3" y="13.5" width="5.5" height="6.5" rx="1" />
      <rect x="9.25" y="9" width="5.5" height="11" rx="1" />
      <rect x="15.5" y="15.5" width="5.5" height="4.5" rx="1" />
      <path d="M11.1 12.2l1 1 1.9-2.1" />
    </>
  ),
  spinner: (
    <>
      <circle cx="12" cy="12" r="7.5" />
      <path d="M12 4.5v3M12 16.5v3M4.5 12h3M16.5 12h3M6.7 6.7l2.1 2.1M15.2 15.2l2.1 2.1M17.3 6.7l-2.1 2.1M8.8 15.2l-2.1 2.1" />
      <path d="M12 1.2l1.8 2.6h-3.6z" fill="currentColor" stroke="none" />
    </>
  ),
};

/** Decorative icon. Pair with a visible label. */
export function SlideTypeIcon({
  type,
  className = "h-5 w-5",
}: {
  type: string;
  className?: string;
}) {
  const icon = Object.prototype.hasOwnProperty.call(ICONS, type)
    ? ICONS[type as SlideTypeName]
    : ICONS.content;

  return (
    <svg
      viewBox="0 0 24 24"
      width="20"
      height="20"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
      focusable="false"
    >
      {icon}
    </svg>
  );
}

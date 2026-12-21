import type { ReactNode } from "react";
import type { SlideTypeName } from "@slide-solution/shared";

// Original slide-type icons drawn for this project on a 24x24 grid, rounded
// strokes, currentColor — no icon-library paths copied. Decorative only
// (aria-hidden): every use is paired with a text label.

const ICONS: Record<SlideTypeName, ReactNode> = {
  pickanswer: (
    <>
      <rect x="3" y="3.5" width="5.5" height="5.5" rx="1.2" />
      <path d="M4.4 6.3l1.1 1.1 1.8-2.1" />
      <path d="M11.5 6.2H21" />
      <rect x="3" y="9.25" width="5.5" height="5.5" rx="1.2" />
      <path d="M11.5 12H21" />
      <rect x="3" y="15" width="5.5" height="5.5" rx="1.2" />
      <path d="M11.5 17.8H21" />
    </>
  ),
  truefalse: (
    <>
      <rect x="3" y="6" width="8" height="12" rx="2" />
      <path d="M5 12l1.8 1.8L9.8 10" />
      <rect x="13" y="6" width="8" height="12" rx="2" />
      <path d="M15.2 9.6l3.6 4.8M18.8 9.6l-3.6 4.8" />
    </>
  ),
  correctorder: (
    <>
      <path d="M4 6h8M4 12h8M4 18h8" />
      <path d="M16.5 4v16" />
      <path d="M14 17.5l2.5 2.5 2.5-2.5" />
    </>
  ),
  matchpairs: (
    <>
      <circle cx="5" cy="5" r="1.7" />
      <circle cx="5" cy="12" r="1.7" />
      <circle cx="5" cy="19" r="1.7" />
      <circle cx="19" cy="5" r="1.7" />
      <circle cx="19" cy="12" r="1.7" />
      <circle cx="19" cy="19" r="1.7" />
      <path d="M6.8 5.6C10 6.8 14 9.6 17.2 11.4" />
      <path d="M6.8 18.4C10 17.2 14 14.4 17.2 12.6" />
    </>
  ),
  shortanswer: (
    <>
      <rect x="3" y="7" width="18" height="10" rx="2.5" />
      <path d="M7 10.2v3.6" />
      <path d="M11 12h6.5" />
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

/** Decorative slide-type icon (aria-hidden); pair with a visible text label. */
export function SlideTypeIcon({
  type,
  className = "h-5 w-5",
}: {
  type: string;
  className?: string;
}) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      {ICONS[type as SlideTypeName] ?? ICONS.content}
    </svg>
  );
}

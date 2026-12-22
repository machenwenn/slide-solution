import type { ReactNode } from "react";
import type { SlideTypeName } from "@slide-solution/shared";

const ICONS: Record<SlideTypeName, ReactNode> = {
  pickanswer: (
    <>
      <path d="m2.5 5 2 2 4-4M12 5h9M12 12h9M12 19h6" />
      <circle cx="5" cy="12" r="2" />
      <circle cx="5" cy="19" r="2" />
    </>
  ),
  truefalse: (
    <path d="m2 7 3 3 5-6M16 3 8 21m7-7 6 6m0-6-6 6" />
  ),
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
      <path d="M5 19V10M12 19V4M19 19v-6" strokeWidth={3.5} />
    </>
  ),
  wordcloud: (
    <path d="M7 19a5 5 0 0 1-.7-9.95 6 6 0 0 1 11.6.95A4.5 4.5 0 0 1 17.5 19ZM7 14h3m3.5 0H17M10 10h4" />
  ),
  opentext: (
    <path d="M6 4h12a3 3 0 0 1 3 3v7a3 3 0 0 1-3 3h-7l-6 4v-4.2A3 3 0 0 1 3 14V7a3 3 0 0 1 3-3ZM7.5 9h9m-9 4h5" />
  ),
  content: (
    <>
      <rect x="2" y="4" width="20" height="16" rx="3" />
      <path d="M6 9h12M6 13h7M6 16h4" />
    </>
  ),
  leaderboard: (
    <path d="M8.5 20V9h7v11M8.5 13h-6v7h19v-5h-6M10 4l2-1v3" />
  ),
  spinner: (
    <>
      <circle cx="12" cy="13" r="8.5" />
      <path d="M12 13 4.6 8.75M12 13l7.4-4.25M12 13v8.5" />
      <path d="M9 2h6l-3 6Z" fill="currentColor" />
      <circle cx="12" cy="13" r="1.5" fill="currentColor" />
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

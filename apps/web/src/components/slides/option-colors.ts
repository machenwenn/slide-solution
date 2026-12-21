// Fixed 4-color palette for quiz option boxes (deck editor preview, host
// console, projector, player phone): yellow, blue, green, red. The classes
// are semantic (opt-N-*) backed by theme CSS variables, so light surfaces get
// tinted 50 backgrounds with 900 text while the stage (projector) theme keeps
// deep 950 backgrounds with 300 text — same association on every surface.
// The classes MUST stay literal strings — Tailwind only generates CSS for
// class names it can see verbatim in the scanned sources.
export const OPTION_COLORS: readonly { box: string; bar: string }[] = [
  { box: "border-opt-1-border bg-opt-1-bg text-opt-1-fg", bar: "bg-opt-1-bar" },
  { box: "border-opt-2-border bg-opt-2-bg text-opt-2-fg", bar: "bg-opt-2-bar" },
  { box: "border-opt-3-border bg-opt-3-bg text-opt-3-fg", bar: "bg-opt-3-bar" },
  { box: "border-opt-4-border bg-opt-4-bg text-opt-4-fg", bar: "bg-opt-4-bar" },
];

const FALLBACK = {
  box: "border-opt-fallback-border bg-opt-fallback-bg text-opt-fallback-fg",
  bar: "bg-opt-fallback-bar",
};

/** Palette entry for an option index (cycles if a slide ever has > 4 options). */
export function optionColor(index: number): { box: string; bar: string } {
  return OPTION_COLORS[index % OPTION_COLORS.length] ?? FALLBACK;
}

// Fixed 4-color palette for quiz option boxes, identical on every surface
// (deck editor preview, host console, projector, player phone): yellow,
// blue, green, red. The classes MUST stay literal strings — Tailwind only
// generates CSS for class names it can see verbatim in the scanned sources.
export const OPTION_COLORS: readonly { box: string; bar: string }[] = [
  { box: "border-yellow-500 bg-yellow-950 text-yellow-300", bar: "bg-yellow-500" },
  { box: "border-blue-500 bg-blue-950 text-blue-300", bar: "bg-blue-500" },
  { box: "border-green-500 bg-green-950 text-green-300", bar: "bg-green-500" },
  { box: "border-red-500 bg-red-950 text-red-300", bar: "bg-red-500" },
];

const FALLBACK = { box: "border-gray-600 bg-gray-900 text-gray-200", bar: "bg-gray-500" };

/** Palette entry for an option index (cycles if a slide ever has > 4 options). */
export function optionColor(index: number): { box: string; bar: string } {
  return OPTION_COLORS[index % OPTION_COLORS.length] ?? FALLBACK;
}

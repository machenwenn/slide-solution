// Spinner wheel geometry + segment building. Pure and unit-tested: the server
// draws the winner (pickSpinnerWinner in slides.ts), clients only need to
// agree on segment colors/positions so every screen shows the same wheel.
// Modular by design: WheelSegment is the extension point for later constraints
// (weighted segments, per-participant images, ...).

export interface WheelSegment {
  id: string;
  label: string;
  color: string;
}

/** Distinct, colorblind-friendly-ish palette; cycled when there are more names. */
export const WHEEL_PALETTE: readonly string[] = [
  "#ef4444",
  "#f59e0b",
  "#22c55e",
  "#3b82f6",
  "#8b5cf6",
  "#ec4899",
  "#f97316",
  "#14b8a6",
  "#eab308",
  "#6366f1",
  "#84cc16",
  "#06b6d4",
];

/** djb2 string hash: stable across processes and screens. */
export function hashString(input: string): number {
  let h = 5381;
  for (let i = 0; i < input.length; i++) {
    h = ((h << 5) + h + input.charCodeAt(i)) | 0;
  }
  return Math.abs(h);
}

/** Deterministic color per participant id: same participant, same color on every screen. */
export function colorForParticipant(participantId: string): string {
  return WHEEL_PALETTE[hashString(participantId) % WHEEL_PALETTE.length] ?? "#9ca3af";
}

/** Builds the wheel segments from the participant list (join order preserved). */
export function buildWheelSegments(
  participants: readonly { id: string; displayName: string }[],
): WheelSegment[] {
  return participants.map((p) => ({
    id: p.id,
    label: p.displayName,
    color: colorForParticipant(p.id),
  }));
}

/** Normalizes an angle in degrees to [0, 360). */
export function normalizeAngle(deg: number): number {
  return ((deg % 360) + 360) % 360;
}

/** Wheel-space angle of the center of segment `index` (segment 0 spans [0, 360/count)). */
export function segmentCenterAngle(index: number, count: number): number {
  if (count <= 0) return 0;
  const seg = 360 / count;
  return index * seg + seg / 2;
}

/**
 * Final wheel rotation so that the center of segment `targetIndex` lands under
 * the fixed pointer at the top (0 deg). The wheel always rotates forward by
 * `fullTurns` complete turns plus the remaining delta, so consecutive spins
 * keep their momentum. Pure: same inputs, same output.
 */
export function computeSpinTarget(
  fromAngle: number,
  targetIndex: number,
  count: number,
  fullTurns = 5,
): number {
  if (count <= 0) return fromAngle;
  const targetMod = normalizeAngle(-segmentCenterAngle(targetIndex, count));
  const currentMod = normalizeAngle(fromAngle);
  let delta = targetMod - currentMod;
  if (delta <= 0) delta += 360;
  return fromAngle + fullTurns * 360 + delta;
}

/** easeOutQuint easing for the spin animation. */
export function easeOutQuint(t: number): number {
  const clamped = Math.min(1, Math.max(0, t));
  return 1 - Math.pow(1 - clamped, 5);
}

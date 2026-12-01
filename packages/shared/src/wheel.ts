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

/**
 * Builds the wheel segments from the participant list (join order preserved).
 * When the server provides a color assignment for this slide (slideState
 * wheelColors), it wins: every screen then renders the identical wheel.
 * Falls back to the deterministic per-id color otherwise (tests, pre-join).
 */
export function buildWheelSegments(
  participants: readonly { id: string; displayName: string }[],
  colorMap?: Record<string, string>,
): WheelSegment[] {
  return participants.map((p) => ({
    id: p.id,
    label: p.displayName,
    color: colorMap?.[p.id] ?? colorForParticipant(p.id),
  }));
}

/** Fisher-Yates shuffle with an injected RNG (pure, testable). */
function shuffled<T>(items: readonly T[], rand: () => number): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [out[i], out[j]] = [out[j] as T, out[i] as T];
  }
  return out;
}

/**
 * Participants still on the wheel: excluded ids (host action "spin_remove")
 * leave the wheel entirely — no segment remains for them.
 */
export function activeWheelParticipants<T extends { id: string }>(
  participants: readonly T[],
  excludedIds: readonly string[],
): T[] {
  const excluded = new Set(excludedIds);
  return participants.filter((p) => !excluded.has(p.id));
}

/**
 * Random color assignment for the wheel, computed server-side on every
 * participant join (so all colors reshuffle each time) and stored in the
 * slide's state.
 *
 * Rules:
 * - base of 12 hand-picked distinct colors, randomly shuffled;
 * - when there are more participants than base colors, extra colors are
 *   generated with the golden-angle hue rule (hue += 137.508deg from a random
 *   phase): unlimited, well-spread, never hardcoded;
 * - adjacency rule: two neighboring segments on the wheel (cyclically,
 *   including last/first) never share the same color.
 *
 * Pure: the RNG is injected.
 */
export function assignWheelColors(
  participantIds: readonly string[],
  rand: () => number = Math.random,
): Record<string, string> {
  const n = participantIds.length;
  const candidates = shuffled(WHEEL_PALETTE, rand);
  if (n > candidates.length) {
    const phase = rand() * 360;
    for (let i = candidates.length; i < n; i++) {
      const hue = (phase + i * 137.508) % 360;
      candidates.push(`hsl(${hue.toFixed(1)}, 70%, 55%)`);
    }
  }
  const pool = [...candidates];
  const assigned: string[] = [];
  for (let i = 0; i < n; i++) {
    const prev = i > 0 ? assigned[i - 1] : undefined;
    const mustDifferFromFirst = n > 1 && i === n - 1;
    const first = n > 1 ? assigned[0] : undefined;
    let chosen = pool.find((c) => c !== prev && (!mustDifferFromFirst || c !== first));
    if (chosen === undefined) chosen = pool.find((c) => c !== prev);
    if (chosen === undefined) chosen = pool[0] ?? "#9ca3af";
    assigned.push(chosen);
    pool.splice(pool.indexOf(chosen), 1);
  }
  const map: Record<string, string> = {};
  participantIds.forEach((id, i) => {
    map[id] = assigned[i] as string;
  });
  return map;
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
 * Screen angle of the fixed pointer. Canvas angles grow clockwise from the
 * +x axis (y axis points down), so the top of the wheel is 270 deg.
 */
export const WHEEL_POINTER_ANGLE_DEG = 270;

/**
 * Deterministic per-spin offset inside the target segment (derived from the
 * server draw timestamp, so every screen stops at the same angle). Kept within
 * +/-30% of the segment width: the wheel always lands inside the winner's
 * segment, never on a border.
 */
export function spinOffsetDeg(spinKey: number, count: number): number {
  if (count <= 0) return 0;
  const seg = 360 / count;
  const r = (hashString(String(spinKey)) % 1000) / 1000; // [0, 1)
  return (r - 0.5) * seg * 0.6;
}

/**
 * Final wheel rotation so that segment `targetIndex` (at `offsetDeg` from its
 * center, clamped inside the segment) lands under the fixed top pointer
 * (WHEEL_POINTER_ANGLE_DEG). The wheel always rotates forward by `fullTurns`
 * complete turns plus the remaining delta, so consecutive spins keep their
 * momentum. Pure: same inputs, same output.
 */
export function computeSpinTarget(
  fromAngle: number,
  targetIndex: number,
  count: number,
  fullTurns = 5,
  offsetDeg = 0,
): number {
  if (count <= 0) return fromAngle;
  const seg = 360 / count;
  const jitter = Math.max(-(seg / 2) + 1, Math.min(seg / 2 - 1, offsetDeg));
  const center = segmentCenterAngle(targetIndex, count) + jitter;
  const targetMod = normalizeAngle(WHEEL_POINTER_ANGLE_DEG - center);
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

/**
 * Duration of a launched spin (fast start, slow deceleration, lands on the
 * winner). Shared so every screen hides the winner name for the same time.
 */
export const SPIN_DURATION_MS = 5000;

/** Idle rotation speed at rest (deg/s): slow enough to feel calm, visible enough to feel alive. */
export const WHEEL_IDLE_DEG_PER_SEC = 8;

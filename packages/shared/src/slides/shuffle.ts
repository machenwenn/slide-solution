/**
 * Deterministic PRNG (mulberry32) + Fisher-Yates over indexes. Pure: the
 * server-side `mask` of ordering/matching slides and the correctness checks
 * must compute the identical permutation on every call, so no Math.random
 * here (client-side display shuffling uses its own random helper instead).
 */
export function deterministicShufflePermutation(length: number, seed: number): number[] {
  const perm = Array.from({ length }, (_, i) => i);
  let a = seed >>> 0;
  const rand = () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  for (let i = length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [perm[i], perm[j]] = [perm[j] as number, perm[i] as number];
  }
  // Never the identity for length >= 2, so a configured order is never shown as-is.
  if (length >= 2 && perm.every((v, i) => v === i)) {
    [perm[0], perm[1]] = [perm[1] as number, perm[0] as number];
  }
  return perm;
}

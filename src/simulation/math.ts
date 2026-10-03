/**
 * Shared scalar math (pure, dependency-free). Helpers here are canonical:
 * don't re-derive them locally.
 */

/**
 * Wraps an angle (rad) to [−π, π] — its shortest signed representation.
 * Serves heading deltas ("did the rider turn past 90°?") and trick scoring
 * ("how much rotation is left at touchdown?") alike.
 */
export function wrapPi(rad: number): number {
  const turn = Math.PI * 2;
  return rad - Math.round(rad / turn) * turn;
}

/** Clamps to [0, 1] — the unit interval of every blend/ease in the sim. */
export function clamp01(t: number): number {
  return Math.max(0, Math.min(1, t));
}

/** Clamps to [a, b] (a ≤ b assumed). */
export function clamp(t: number, a: number, b: number): number {
  return Math.max(a, Math.min(b, t));
}

/**
 * Hermite smoothstep on [a, b], free of any fixed length — the canonical
 * ease of every response curve in the sim (grip, authority, recovery), one
 * home so their curves agree. Collapses to the unit-interval smoothstep at
 * (t, 0, 1). `b <= a` reads as a step at b (degenerate windows are switches,
 * not NaN).
 */
export function smoothstep01(x: number, a: number, b: number): number {
  if (b <= a) return x >= b ? 1 : 0;
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
}

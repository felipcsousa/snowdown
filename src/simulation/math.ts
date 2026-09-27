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

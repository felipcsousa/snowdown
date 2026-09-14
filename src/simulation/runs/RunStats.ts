/**
 * First-pass run outcome (P7). Plain data, UI-independent; the final score
 * formula comes later — this only observes what actually happened.
 */
export interface RunStats {
  /** Sim time while RUNNING (elapsedTicks / hz). */
  timeSec: number;
  /** Integrated 3D path length. */
  distanceM: number;
  /** Sum of downward elevation changes (rollers don't cancel the climb back). */
  verticalDropM: number;
  maxSpeedMs: number;
  /** distanceM / timeSec. */
  avgSpeedMs: number;
  /** Grounded with skidRatio ≤ CARVE_SKID_MAX. */
  cleanCarveSec: number;
  /** Grounded with skidRatio ≥ SKID_MIN. */
  skidSec: number;
  airtimeSec: number;
  /** Landings with impact ≥ FALL_IMPACT_MS while RUNNING. */
  falls: number;
}

export const CARVE_SKID_MAX = 0.15;
export const SKID_MIN = 0.5;
export const FALL_IMPACT_MS = 8.5;

/** Hard landing while RUNNING: airborne → grounded with strong downward vy. */
export function detectFall(
  prev: { grounded: boolean },
  curr: { grounded: boolean; velocity: { y: number } },
): boolean {
  return !prev.grounded && curr.grounded && curr.velocity.y < -FALL_IMPACT_MS;
}

export function createRunStats(): RunStats {
  return {
    timeSec: 0,
    distanceM: 0,
    verticalDropM: 0,
    maxSpeedMs: 0,
    avgSpeedMs: 0,
    cleanCarveSec: 0,
    skidSec: 0,
    airtimeSec: 0,
    falls: 0,
  };
}

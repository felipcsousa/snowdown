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
  /** RIDING → FALLEN transitions while RUNNING (observed from the rider
   *  condition FSM — RunSystem never guesses the event itself). */
  falls: number;
}

export const CARVE_SKID_MAX = 0.15;
export const SKID_MIN = 0.5;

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

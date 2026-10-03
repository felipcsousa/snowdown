import type { PisteDifficulty } from '../mountain/MountainDefinition';

/**
 * Ride-feel tuning for the piste bake (ADR-012 sibling of SnowboardTuning):
 * the grade floors/ceilings, start-kick ramps and design speeds the groomed
 * corridors are shaped to. Values are consumed by the PinePeak terrain bake —
 * mechanical constants here, geometry in the bake.
 */

/** Minimum groomed fall-line drop (m per m) — no flats that trap a rider. */
export const MIN_GRADE = 0.045;
/** Summit roll-off: minimum grade over the first metres of summit runs. */
export const SUMMIT_KICK_GRADE = Math.tan((11 * Math.PI) / 180);
export const SUMMIT_KICK_M = 90;
/** Every other start gate rolls off a shorter cut ramp. */
export const START_KICK_GRADE = Math.tan((9 * Math.PI) / 180);
export const START_KICK_M = 50;
/**
 * Flow floor per difficulty (deg): below ~4–6° a board bleeds speed and a
 * run turns into a push (P14 flow audit — tools/pinepeak/flow.ts). Capped
 * per piste at FLOW_FLOOR_OF_MEAN × its mean grade so both pads stay pinned.
 */
export const FLOW_GRADE_DEG: Record<PisteDifficulty, number> = {
  // A green is gentle, not slow: at 4° a board tops out near 28 km/h and the
  // run became a crawl. The table is intentional — green's flow floor is the
  // steepest of the ladder (7° ≈ a 40 km/h cruise, 55 in a tuck).
  green: 7,
  orange: 4.5,
  blue: 5,
  red: 6,
  black: 6,
};
export const FLOW_FLOOR_OF_MEAN = 0.85;
/** Steepest groomed pitch per difficulty (deg) — the challenge ladder. */
export const MAX_GRADE_DEG: Record<PisteDifficulty, number> = {
  green: 15,
  orange: 18,
  blue: 21,
  red: 30,
  black: 36,
};
/** Berm design speed (m/s): banks sized so a carve at this speed sits in them. */
export const BERM_SPEED_MS = 14;
/**
 * Top speed (m/s) a groomed crest must never launch a rider at: the bake
 * caps the convex (steepening) curvature of the fall line so a rider at this
 * speed stays in contact (v²·κ < g) — see limitConvexCurvature in the bake.
 */
export const LAUNCH_SAFE_SPEED_MS = 24;

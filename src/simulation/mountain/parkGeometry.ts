import type { JibDefinition, KickerDefinition } from './MountainDefinition';

/**
 * Pure park-feature geometry (P20): where a point sits relative to a jump or
 * a jib, in the feature's own frame. Shared by the pop timing, the trick
 * judge and the presentation — the ONE definition of "on the lip" (the two
 * windows below) / "in the sweet spot" everywhere.
 */

/** Position in a kicker's frame: metres along its axis from the ramp foot
 *  (lip at `length`) and across it from the centreline (signed). */
export interface KickerStation {
  along: number;
  across: number;
}

export function kickerStation(k: KickerDefinition, x: number, z: number): KickerStation {
  const dx = x - k.origin.x;
  const dz = z - k.origin.z;
  return { along: dx * k.dirX + dz * k.dirZ, across: -dx * k.dirZ + dz * k.dirX };
}

/** Window before the lip (m) where a released pop is "on the lip". */
export const LIP_POP_WINDOW_M = 2.6;
/** Window before the lip (m) in which leaving the snow still counts as
 *  taking off FROM the kicker (trick attribution). Deliberately wider than
 *  the pop window: the judge credits the ramp's lift to jumps launched near
 *  the lip, while the pop bonus demands sharper release timing. */
export const LIP_TAKEOFF_M = 3;

/** `along` (m) sits inside the pop-release window before the lip — a pop
 *  released here earns the timed lip bonus. */
export function onPopLip(k: KickerDefinition, along: number): boolean {
  return along >= k.length - LIP_POP_WINDOW_M;
}

/** `along` (m) is close enough to the lip that a takeoff here is attributed
 *  to the kicker (the trick judge's "off the kicker" flag). */
export function onTakeoffLip(k: KickerDefinition, along: number): boolean {
  return along > k.length - LIP_TAKEOFF_M;
}

/** The kicker whose ramp (x, z) is on, or null. */
export function kickerRampAt(
  kickers: readonly KickerDefinition[],
  x: number,
  z: number,
): { kicker: KickerDefinition; station: KickerStation } | null {
  for (const k of kickers) {
    const st = kickerStation(k, x, z);
    if (st.along >= 0 && st.along <= k.length + 0.4 && Math.abs(st.across) <= k.width / 2 + 0.3) {
      return { kicker: k, station: st };
    }
  }
  return null;
}

export type LandingZone = 'none' | 'knuckle' | 'sweet' | 'long';

/**
 * Where a touchdown at (x, z) falls on the jump taken off from `k`: short
 * (on the deck or the knuckle — flat and heavy), in the sweet spot, or long
 * (past it — the slope is steepening under a dropping rider).
 */
export function landingZone(k: KickerDefinition, x: number, z: number): LandingZone {
  const st = kickerStation(k, x, z);
  const past = st.along - k.length;
  if (past < -1) return 'none';
  if (past < k.sweetFromM) return 'knuckle';
  if (past <= k.sweetToM) return 'sweet';
  return 'long';
}

/** Position on a jib: fraction along it (0..1) and signed offset (m). */
export interface JibStation {
  t: number;
  offset: number;
  /** Jib length (m) and axis (XZ unit). */
  length: number;
  ux: number;
  uz: number;
}

export function jibStation(j: JibDefinition, x: number, z: number): JibStation {
  const dx = j.b.x - j.a.x;
  const dz = j.b.z - j.a.z;
  const length = Math.hypot(dx, dz) || 1;
  const ux = dx / length;
  const uz = dz / length;
  const rx = x - j.a.x;
  const rz = z - j.a.z;
  return { t: (rx * ux + rz * uz) / length, offset: -rx * uz + rz * ux, length, ux, uz };
}

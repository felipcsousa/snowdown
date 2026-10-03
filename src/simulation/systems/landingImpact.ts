import type { Vec3 } from '../state/Vec3';

/**
 * The landing-impact projection shared by the trick judge and the fall FSM:
 * the LAST AIRBORNE velocity (pre-contact resolution) projected onto the
 * landing normal, in m/s — positive into the surface. Both systems MUST read
 * the same number (the judge's crash and the condition FSM's hard landing are
 * two views of one impact), so this projection lives here and nowhere else.
 *
 * Unclamped by design: the trick judge applies its own `max(0, …)` where the
 * penalty math needs a magnitude, while the fall FSM compares the raw
 * projection against its threshold.
 */
export function landingImpactMs(velocity: Readonly<Vec3>, normal: Readonly<Vec3>): number {
  return -(velocity.x * normal.x + velocity.y * normal.y + velocity.z * normal.z);
}

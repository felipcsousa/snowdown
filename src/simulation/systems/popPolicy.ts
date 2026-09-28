import type { PlayerState } from '../state/PlayerState';

/**
 * Loaded-pop policy (P20) — ONE home for the charge curve, the takeoff
 * bonuses and the release window. The Simulation orchestrates the discrete
 * press/release, the physics spends the impulse, the presentation reads the
 * charge: all three import from here so the numbers can never drift apart.
 */

/** Longest useful pop load (s): past it, holding adds nothing. */
export const POP_MAX_CHARGE_SEC = 0.45;
/** Impulse scale of a tap and of a full load. */
export const POP_TAP_SCALE = 0.78;
export const POP_FULL_SCALE = 1.05;
/** Extra impulse for a release inside the lip window. */
export const LIP_POP_BONUS = 1.1;
/** Share of the pop that survives on a kicker ramp (the ramp lifts). */
export const KICKER_POP_SHARE = 0.5;
/** Grace after leaving the snow in which a released pop still fires (s). */
export const POP_COYOTE_SEC = 0.12;

/** Pop impulse scale for `chargeSec` of load (eased: early load counts most). */
export function popScaleFor(chargeSec: number): number {
  const t = Math.min(1, Math.max(0, chargeSec / POP_MAX_CHARGE_SEC));
  return POP_TAP_SCALE + (POP_FULL_SCALE - POP_TAP_SCALE) * (1 - (1 - t) * (1 - t));
}

/** Normalised pop load 0..1 (the presentation's crouch amount). */
export function popCharge01(chargeSec: number): number {
  return Math.min(1, Math.max(0, chargeSec / POP_MAX_CHARGE_SEC));
}

/** Grounded, or only just airborne (a late release off a lip still pops). */
export function canPop(player: Readonly<PlayerState>, grounded = player.grounded): boolean {
  return grounded || (player.airtimeSec > 0 && player.airtimeSec < POP_COYOTE_SEC);
}

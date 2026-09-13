import type { PlayerState } from '../../simulation/state/PlayerState';

/**
 * Motion-feedback switches (ADR-014). Every effect is data-driven and can be
 * turned off independently (F6/F7/F8/F10).
 */
export interface FeedbackSettings {
  /** Procedural wind placeholder (WebAudio). */
  wind: boolean;
  /** Camera shake on landings. */
  shake: boolean;
  /** High-speed radial lines overlay. */
  speedLines: boolean;
  /** Landing camera impulse (dip). */
  landingImpulse: boolean;
}

export const DEFAULT_FEEDBACK: FeedbackSettings = {
  wind: true,
  shake: true,
  speedLines: true,
  landingImpulse: true,
};

/** Vertical impact below this (m/s) is a non-event. */
export const IMPACT_MIN_MS = 4;
/** Airtime below this is a bump, not a landing. */
export const IMPACT_MIN_AIR_SEC = 0.12;

export interface ImpactEvent {
  /** |vy| just before touchdown (m/s) — the data driving every intensity. */
  verticalSpeedMs: number;
  airtimeSec: number;
}

/**
 * Landing detection from consecutive simulation states. Pure: works headless
 * in tests and in the live loop alike. Null when nothing happened.
 */
export function detectImpact(
  previous: Readonly<PlayerState>,
  current: Readonly<PlayerState>,
): ImpactEvent | null {
  if (previous.grounded || !current.grounded) return null;
  if (previous.airtimeSec < IMPACT_MIN_AIR_SEC) return null;
  const verticalSpeedMs = Math.abs(previous.velocity.y);
  if (verticalSpeedMs < IMPACT_MIN_MS) return null;
  return { verticalSpeedMs, airtimeSec: previous.airtimeSec };
}

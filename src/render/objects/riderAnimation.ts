import type { RiderCondition } from '../../simulation/state/RiderCondition';
import type { TrickGrab } from '../../simulation/state/PlayerState';

/**
 * Rider animation state machine (presentation only). Maps the interpolated
 * simulation state + held inputs to target blend weights over the clip
 * library authored by tools/blender/animate_rider.py. Pure: the avatar owns
 * the AnimationMixer, smoothing and clip times.
 *
 * Grounded riding is a priority cascade — each layer takes its share of what
 * the layers above left: skate push > brake > tuck > carve (toe/heel) > ride.
 * Air, fall/recover and the chairlift seat are exclusive states.
 */

export const RIDER_CLIPS = [
  'ride',
  'carve_toe',
  'carve_heel',
  'brake',
  'tuck',
  'air',
  'grab',
  'grab_nose',
  'grab_tail',
  'grab_method',
  'skate',
  'fall',
  'recover',
  'fall_toe',
  'recover_toe',
  'shake',
  'seated',
  'walk_carry',
  'stand_carry',
] as const;
export type RiderClip = (typeof RIDER_CLIPS)[number];

export interface RiderAnimInput {
  seated: boolean;
  condition: RiderCondition;
  conditionSec: number;
  grounded: boolean;
  airtimeSec: number;
  /** TrickSystem grab held (airborne). */
  grabbing: boolean;
  /** Which grab (picks the clip; indy/none → the generic grab). */
  grab?: TrickGrab;
  speedMs: number;
  /** Signed edge angle (deg): positive = toe edge. */
  edgeAngleDeg: number;
  /** 0..1 */
  edgePressure: number;
  /** Held analog inputs 0..1. */
  brake: number;
  tuck: number;
  /** Decaying skate pulse (1 on press, −SKATE_PULSE_DECAY/s). */
  skatePulse: number;
  /** Steering input (−1..1, + = toe side): the body leads the edge. */
  steer?: number;
  /** Which edge caught when the rider went down (toe = pitched forward). */
  fallSide?: 'toe' | 'heel';
  /** 0..1 landing absorption pulse (decays after touchdown). */
  landing?: number;
  /** Unstrapped, walking with the board (speedMs = walking speed). */
  onFoot?: boolean;
}

/** Walking speed (m/s) at which walk_carry plays at 1× (authored stride). */
const WALK_CLIP_SPEED_MS = 1.2;

export interface RiderAnimTargets {
  weights: Record<RiderClip, number>;
  /** Clips whose time is driven by state (normalized 0..1), not the clock. */
  progress: Partial<Record<RiderClip, number>>;
  /** Playback rate for the free-running loops. */
  loopRate: number;
}

/** Must match GameApp's skate pulse decay (units/s). */
export const SKATE_PULSE_DECAY = 1.8;
/** Fall clip plays over this many seconds of FALLEN (down by fallDownSec). */
export const FALL_ANIM_SEC = 0.7;
/** Getting up takes the first part of RECOVERING… */
export const RECOVER_ANIM_SEC = 1.2;
/** …then the rider shakes the snow off (both ≈ tuning.fallRecoverSec). */
export const SHAKE_ANIM_SEC = 1.2;
/** Skate clip length (s) — one push per press. */
export const SKATE_CLIP_SEC = 1.0;
/** Airtime before the air pose takes over (small hops stay in stance). */
const AIR_DELAY_SEC = 0.12;
/** Edge angle (deg) at which the carve pose is fully in. */
const FULL_CARVE_DEG = 32;
/** How far the steering input alone drives the carve pose (0..1). */
const ANTICIPATION = 0.6;

const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);

function zeroWeights(): Record<RiderClip, number> {
  const w = {} as Record<RiderClip, number>;
  for (const c of RIDER_CLIPS) w[c] = 0;
  return w;
}

export function riderAnimTargets(s: Readonly<RiderAnimInput>): RiderAnimTargets {
  const weights = zeroWeights();
  const progress: Partial<Record<RiderClip, number>> = {};
  const speedK = clamp01(s.speedMs / 20);
  const loopRate = 0.8 + 0.5 * speedK;

  if (s.seated) {
    weights.seated = 1;
    return { weights, progress, loopRate: 1 };
  }
  if (s.onFoot) {
    const walking = s.speedMs > 0.2;
    weights[walking ? 'walk_carry' : 'stand_carry'] = 1;
    return {
      weights,
      progress,
      loopRate: walking ? Math.max(0.5, s.speedMs / WALK_CLIP_SPEED_MS) : 1,
    };
  }
  const toeFall = s.fallSide === 'toe';
  if (s.condition === 'FALLEN') {
    const clip = toeFall ? 'fall_toe' : 'fall';
    weights[clip] = 1;
    progress[clip] = clamp01(s.conditionSec / FALL_ANIM_SEC);
    return { weights, progress, loopRate };
  }
  if (s.condition === 'RECOVERING') {
    if (s.conditionSec < RECOVER_ANIM_SEC) {
      const clip = toeFall ? 'recover_toe' : 'recover';
      weights[clip] = 1;
      progress[clip] = clamp01(s.conditionSec / RECOVER_ANIM_SEC);
    } else {
      weights.shake = 1;
      progress.shake = clamp01((s.conditionSec - RECOVER_ANIM_SEC) / SHAKE_ANIM_SEC);
    }
    return { weights, progress, loopRate };
  }
  if (!s.grounded && s.airtimeSec > AIR_DELAY_SEC) {
    if (s.grabbing) {
      const kind = s.grab === 'nose' || s.grab === 'tail' || s.grab === 'method' ? s.grab : null;
      weights[kind ? (`grab_${kind}` as RiderClip) : 'grab'] = 1;
    } else {
      weights.air = 1;
    }
    return { weights, progress, loopRate: 1 };
  }

  let rest = 1;
  const skate = s.skatePulse > 0 ? clamp01(s.skatePulse / 0.15) : 0;
  if (skate > 0) {
    weights.skate = skate;
    progress.skate = clamp01((1 - s.skatePulse) / SKATE_PULSE_DECAY / SKATE_CLIP_SEC);
    rest -= skate;
  }
  // Landing: legs absorb the touchdown (deep compression, fading out).
  const absorb = clamp01(s.landing ?? 0) * rest;
  weights.tuck += absorb;
  rest -= absorb;
  weights.brake = clamp01(s.brake) * rest;
  rest -= weights.brake;
  const tuck = clamp01(s.tuck) * rest;
  weights.tuck += tuck;
  rest -= tuck;
  // Carve needs speed: at a standstill the edge angle is just stance. The
  // steering input leads the edge (anticipation): the body commits to the
  // turn before the edge has rolled over.
  const edge = clamp01(Math.abs(s.edgeAngleDeg) / FULL_CARVE_DEG);
  const steer = s.steer ?? 0;
  const lead = clamp01(Math.abs(steer)) * ANTICIPATION;
  const leadWins = lead > edge && Math.abs(steer) > 0.1;
  const drive = Math.max(edge, lead);
  const toe = leadWins ? steer > 0 : s.edgeAngleDeg >= 0;
  const carve = drive * (0.7 + 0.3 * clamp01(s.edgePressure)) * clamp01(s.speedMs / 4) * rest;
  weights[toe ? 'carve_toe' : 'carve_heel'] = carve;
  rest -= carve;
  weights.ride = Math.max(0, rest);
  return { weights, progress, loopRate };
}

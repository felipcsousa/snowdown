import type { RiderCondition } from '../../simulation/state/RiderCondition';
import type { LandingGrade, TrickGrab } from '../../simulation/state/PlayerState';
import { clamp01, smoothstep01 } from '../../simulation/math';
import type { LiftAnim } from './liftAnim';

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
  'fall_sit',
  'recover_sit',
  'seated',
  'chair_sit',
  'chair_stand',
  'walk_carry',
  'stand_carry',
] as const;
export type RiderClip = (typeof RIDER_CLIPS)[number];

/** `sit`: the board stopped under the rider; `slam`: thrown onto the snow. */
export type FallKind = 'sit' | 'slam';

/** The fall / get-up clips of a fall on that side, of that kind. */
export function fallClips(
  side: 'toe' | 'heel' | undefined,
  kind: FallKind | undefined,
): { fall: RiderClip; recover: RiderClip } {
  if (side === 'toe') return { fall: 'fall_toe', recover: 'recover_toe' };
  if (kind === 'sit') return { fall: 'fall_sit', recover: 'recover_sit' };
  return { fall: 'fall', recover: 'recover' };
}

export interface RiderAnimInput {
  seated: boolean;
  /** Getting on or off the chair (liftAnim.ts); wins over `seated`. */
  lift?: LiftAnim | null;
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
  /** How the rider went down: a slow heel-side fall is sat down, not slammed. */
  fallKind?: FallKind;
  /** 0..1 landing absorption pulse (decays after touchdown). */
  landing?: number;
  /** Unstrapped, walking with the board (speedMs = walking speed). */
  onFoot?: boolean;
  /** 0 = clean carve, 1 = full sideslip (the board washing out). */
  skid?: number;
  /** World vertical velocity (m/s): a pop goes straight to the air pose. */
  verticalSpeedMs?: number;
  /** Height above the probed surface (m) — spotting the landing. */
  heightAboveGround?: number;
  // --- body-dynamics feed (riderBodyDynamics.ts; ignored by the clip mix) ---
  /** Trick spin (rad) as TrickSystem reports it. */
  spinRad?: number;
  /** Nose/tail weight input along travel (+ = forward). */
  weightFore?: number;
  /** Terrain roughness 0..1. */
  roughness?: number;
  /** 0..1 riding tail-first (blended). */
  switchBlend?: number;
  /** 0..1 pop load (P20). */
  popCharge?: number;
  landingGrade?: LandingGrade;
  /** Jib balance (geometric, + = right rail side) and whether on a jib. */
  jibBalance?: number;
  onJib?: boolean;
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
/** Fall clip plays over this many seconds of FALLEN (down by fallDownSec).
 *  Invariant: FALL_ANIM_SEC ≤ the sim's tuning.fallDownSec (0.9) — the clip
 *  completes before the sim's fall settles, so the pose reads settled while
 *  the tumble finishes. (Pinned in riderAnimation.test.ts.) */
export const FALL_ANIM_SEC = 0.7;
/** Getting up takes the whole of RECOVERING (tuning.fallRecoverSec). */
export const RECOVER_ANIM_SEC = 1.2;
/** Skate clip length (s) — one push per press. */
export const SKATE_CLIP_SEC = 1.0;
/** Airtime before the air pose takes over (small hops stay in stance). */
const AIR_DELAY_SEC = 0.12;
/** Edge angle (deg) at which the carve pose is fully in. */
const FULL_CARVE_DEG = 32;
/** How far the steering input alone drives the carve pose (0..1). */
const ANTICIPATION = 0.6;
/** Vertical speed (m/s) that reads as a pop / kicker launch: air at once. */
const POP_VY_MS = 2;
/** Speed (m/s) at which the ride stance has sunk into its speed crouch. */
const SPEED_CROUCH_MS = 22;
/** Share of the tuck clip the speed crouch borrows at full speed. */
const SPEED_CROUCH = 0.3;
/** Skid share that turns into the skid pose (brake clip / deep toe carve). */
const SKID_POSE = 0.65;

/** Only riding poses permit additive offsets; other clips own their contacts. */
export function bodyPoseWeight(weights: ReadonlyMap<RiderClip, number>): number {
  let total = 0;
  let riding = 0;
  for (const [clip, weight] of weights) {
    total += weight;
    if (
      clip === 'ride' ||
      clip === 'carve_toe' ||
      clip === 'carve_heel' ||
      clip === 'brake' ||
      clip === 'tuck' ||
      clip === 'air'
    )
      riding += weight;
  }
  return total > 1e-4 ? clamp01(riding / total) : 0;
}

function zeroWeights(): Record<RiderClip, number> {
  const w = {} as Record<RiderClip, number>;
  for (const c of RIDER_CLIPS) w[c] = 0;
  return w;
}

/** State-driven clips hold their last sample while their weight fades out. */
export function clipPlaybackRate(clip: RiderClip, loopRate: number, variation: number): number {
  switch (clip) {
    case 'fall':
    case 'fall_toe':
    case 'recover':
    case 'recover_toe':
    case 'fall_sit':
    case 'recover_sit':
    case 'skate':
    case 'chair_sit':
    case 'chair_stand':
      return 0;
    case 'walk_carry':
      return loopRate;
    case 'stand_carry':
      return 1;
    default:
      return loopRate * variation;
  }
}

/** Share of `chair_sit` spent waiting for the chair, and of `chair_stand`
 *  spent getting ready on the seat (the keys of tools/blender/animate_rider.py). */
export const CHAIR_WAIT_SHARE = 0.3;
export const CHAIR_READY_SHARE = 0.25;

function lerpShare(from: number, t: number): number {
  return from + (1 - from) * clamp01(t);
}

export function riderAnimTargets(s: Readonly<RiderAnimInput>): RiderAnimTargets {
  const weights = zeroWeights();
  const progress: Partial<Record<RiderClip, number>> = {};
  const speedK = clamp01(s.speedMs / 20);
  const loopRate = 0.8 + 0.5 * speedK;

  if (s.lift) {
    // The chair's one-shots, scrubbed: the first part of each is the waiting
    // (for the chair at the bottom, for the ramp at the top).
    const { kind, t } = s.lift;
    if (kind === 'wait' || kind === 'sit') {
      weights.chair_sit = 1;
      progress.chair_sit = kind === 'wait' ? CHAIR_WAIT_SHARE * t : lerpShare(CHAIR_WAIT_SHARE, t);
    } else {
      weights.chair_stand = 1;
      progress.chair_stand =
        kind === 'ready' ? CHAIR_READY_SHARE * t : lerpShare(CHAIR_READY_SHARE, t);
    }
    return { weights, progress, loopRate: 1 };
  }
  if (s.seated) {
    weights.seated = 1;
    return { weights, progress, loopRate: 1 };
  }
  const fall = fallClips(s.fallSide, s.fallKind);
  if (s.condition === 'FALLEN') {
    weights[fall.fall] = 1;
    progress[fall.fall] = clamp01(s.conditionSec / FALL_ANIM_SEC);
    return { weights, progress, loopRate };
  }
  if (s.condition === 'RECOVERING') {
    // Up and riding: the get-up ends on the stance, nothing after it.
    weights[fall.recover] = 1;
    progress[fall.recover] = clamp01(s.conditionSec / RECOVER_ANIM_SEC);
    return { weights, progress, loopRate };
  }
  if (s.onFoot) {
    const walking = smoothstep01((s.speedMs - 0.05) / 0.5, 0, 1);
    weights.walk_carry = walking;
    weights.stand_carry = 1 - walking;
    return { weights, progress, loopRate: Math.max(0, s.speedMs) / WALK_CLIP_SPEED_MS };
  }
  const popped = (s.verticalSpeedMs ?? 0) > POP_VY_MS && s.airtimeSec > 0.02;
  if (!s.grounded && (s.airtimeSec > AIR_DELAY_SEC || popped)) {
    const vy = s.verticalSpeedMs ?? 0;
    const h = s.heightAboveGround ?? 99;
    const spot = vy < -1 ? smoothstep01((1.6 - h) / 1.2, 0, 1) : 0;
    if (s.grabbing) {
      const kind = s.grab === 'nose' || s.grab === 'tail' || s.grab === 'method' ? s.grab : null;
      weights[kind ? (`grab_${kind}` as RiderClip) : 'grab'] = 1 - spot;
      weights.ride = spot;
      return { weights, progress, loopRate: 1 };
    }
    // Spotting the landing: falling toward close snow, the legs come out of
    // the air pose into the riding stance before touchdown.
    weights.air = 1 - spot;
    weights.ride = spot;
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
  // A washing-out edge (skid) reads as the skid pose even without the brake
  // input: heel side = the brake clip, toe side = a deep toe carve (below).
  const skid = clamp01(s.skid ?? 0) * clamp01(s.speedMs / 3);
  const heelSkid = s.edgeAngleDeg < 0 ? skid * SKID_POSE : 0;
  const toeSkid = s.edgeAngleDeg >= 0 ? skid * SKID_POSE : 0;
  weights.brake = Math.max(clamp01(s.brake), heelSkid) * rest;
  rest -= weights.brake;
  // Speed sinks the stance: past cruising speed the rider rides lower and
  // more compact even without the tuck input.
  const speedCrouch = SPEED_CROUCH * clamp01((s.speedMs - 6) / (SPEED_CROUCH_MS - 6));
  const tuck = Math.max(clamp01(s.tuck), speedCrouch) * rest;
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
  const carve =
    Math.max(drive * (0.7 + 0.3 * clamp01(s.edgePressure)), toe ? toeSkid : 0) *
    clamp01(s.speedMs / 4) *
    rest;
  weights[toe ? 'carve_toe' : 'carve_heel'] = carve;
  rest -= carve;
  weights.ride = Math.max(0, rest);
  return { weights, progress, loopRate };
}

/**
 * Blend rate (1/s) toward a clip's target weight. Transitions are not all the
 * same speed: impacts snap (landing, fall), the legs come out of the air
 * quickly, a brake bites fast but releases slowly, edge changes quicken with
 * speed (a fast rider rolls edge to edge in a blink), recoveries ease.
 */
export function clipBlendRate(
  clip: RiderClip,
  rising: boolean,
  s: Readonly<
    Pick<RiderAnimInput, 'condition' | 'conditionSec' | 'grounded' | 'speedMs' | 'landing'>
  >,
): number {
  if (s.condition === 'FALLEN' && s.conditionSec < 0.3) return 18;
  const speedK = clamp01(s.speedMs / 20);
  switch (clip) {
    case 'air':
    case 'grab':
    case 'grab_nose':
    case 'grab_tail':
    case 'grab_method':
      // Into the air a touch soft; out of it (touchdown) almost instantly.
      return rising ? 9 : s.grounded ? 22 : 10;
    case 'brake':
      return rising ? 12 : 5;
    case 'carve_toe':
    case 'carve_heel':
      return 6 + 6 * speedK;
    case 'tuck':
      // Landing absorption rides the tuck clip: it must hit as fast as it lands.
      return (s.landing ?? 0) > 0.2 ? 20 : rising ? 5 : 6;
    case 'skate':
      return 14;
    case 'recover':
    case 'recover_toe':
    case 'recover_sit':
      return 6;
    case 'chair_sit':
    case 'chair_stand':
      // Scrubbed one-shots: in at once, out as the next pose takes over.
      return rising ? 14 : 7;
    case 'seated':
    case 'walk_carry':
    case 'stand_carry':
      return 5;
    default:
      return 8;
  }
}

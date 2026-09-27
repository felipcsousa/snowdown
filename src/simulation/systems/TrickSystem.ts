import type { PlayerState, TrickGrab } from '../state/PlayerState';
import type { JibDefinition } from '../mountain/MountainDefinition';
import { wrapPi } from '../math';

/** Airborne spin rate at full steer (rad/s): a 360 needs ~0.9 s of air. */
export const TRICK_SPIN_RATE = 7.2;
/** Flip rate at full nose/tail weight (rad/s): a flip needs ~1.1 s of air. */
export const TRICK_FLIP_RATE = 5.8;
/** Spin only starts after this much air: rollers never twist the rider (s). */
const TRICK_MIN_AIR_SEC = 0.25;
/** Landings shorter than this never count as tricks (s). */
const TRICK_LANDING_MIN_AIR_SEC = 0.35;
/** Rotation left over at touchdown that still lands clean (rad, ≈46°). */
export const TRICK_LANDING_TOLERANCE_RAD = 0.8;
/** Flips are less forgiving than spins (rad, ≈37°). */
export const TRICK_FLIP_TOLERANCE_RAD = 0.65;
/** Leftover rotation that still reads as a PERFECT landing (rad, ≈14°). */
export const TRICK_PERFECT_RAD = 0.25;
/** Grab input threshold. */
const GRAB_INPUT = 0.5;
/** Nose/tail weight that selects a flip (or a nose/tail grab). */
const AXIS_INPUT = 0.5;
/** Jib contact: extra lateral slack (m) and height band over the top (m). */
const JIB_SLACK_M = 0.25;
const JIB_TOP_BAND_M = 0.45;
/** Slides shorter than this don't score (s). */
const JIB_MIN_SEC = 0.3;

/** One landed (or botched) trick, drained by the game layer for scoring. */
export interface TrickLanding {
  tick: number;
  airtimeSec: number;
  /** Completed full rotations × 360 (0, 360, 720, …). */
  spinDeg: number;
  /** Completed flips × 360 (signed: + = backflip, − = frontflip). */
  flipDeg: number;
  grabSec: number;
  grab: TrickGrab;
  clean: boolean;
  /** Clean AND nearly no leftover rotation (bonus). */
  perfect: boolean;
  /** Jib box slide (s) — a ground trick: airtime/spin are 0 then. */
  slideSec: number;
}

export interface TrickInput {
  steering: number;
  tuck: number;
  /** −1 = nose weight, +1 = tail weight. */
  frontBackWeight: number;
  brake: number;
}

/** Distance along/across a jib and whether a ground contact is on its top. */
export function onJib(jib: JibDefinition, x: number, y: number, z: number): boolean {
  const dx = jib.b.x - jib.a.x;
  const dz = jib.b.z - jib.a.z;
  const len2 = dx * dx + dz * dz;
  if (len2 < 1e-6) return false;
  const t = ((x - jib.a.x) * dx + (z - jib.a.z) * dz) / len2;
  if (t < 0 || t > 1) return false;
  const px = jib.a.x + dx * t;
  const pz = jib.a.z + dz * t;
  if (Math.hypot(x - px, z - pz) > jib.halfWidth + JIB_SLACK_M) return false;
  const top = jib.a.y + (jib.b.y - jib.a.y) * t;
  return y > top - 0.15 && y < top + JIB_TOP_BAND_M;
}

/**
 * Tricks (deterministic, tick-driven). In the air: steering spins the rider
 * (trickSpinRad); nose/tail weight flips (trickFlipRad) — unless a grab is
 * held, in which case it picks the grab (nose / tail; brake = method;
 * neutral = indy). At touchdown the leftover spin and flip decide the
 * landing: within tolerance it's clean (perfect when nearly square),
 * otherwise the rider catches an edge and falls. On the ground, riding the
 * top of a jib box counts slide time. The physical board is never rotated:
 * spin/flip are a trick layer on top of the ride.
 */
export class TrickSystem {
  readonly landings: TrickLanding[] = [];
  private airSec = 0;
  /** Spawn drops are not jumps: tricks arm after the first ground contact. */
  private armed = false;

  constructor(private readonly jibs: readonly JibDefinition[] = []) {}

  /** Returns true when this tick is a botched landing (forces a fall). */
  update(
    prev: Readonly<PlayerState>,
    curr: PlayerState,
    input: TrickInput,
    dtSec: number,
    tick: number,
  ): boolean {
    if (!curr.grounded) {
      this.endSlide(curr, tick);
      this.airSec += dtSec;
      if (this.armed && this.airSec > TRICK_MIN_AIR_SEC && curr.condition === 'RIDING') {
        curr.trickSpinRad += input.steering * TRICK_SPIN_RATE * dtSec;
        if (input.tuck > GRAB_INPUT) {
          if (curr.trickGrab === 'none') curr.trickGrab = pickGrab(input);
          curr.trickGrabSec += dtSec;
        } else if (Math.abs(input.frontBackWeight) > AXIS_INPUT) {
          // + tail weight → backflip (+), nose weight → frontflip (−)
          curr.trickFlipRad += Math.sign(input.frontBackWeight) * TRICK_FLIP_RATE * dtSec;
        }
      }
      return false;
    }
    let botched = false;
    if (this.armed && !prev.grounded && this.airSec >= TRICK_LANDING_MIN_AIR_SEC) {
      const spin = curr.trickSpinRad;
      const flip = curr.trickFlipRad;
      const spinLeft = Math.abs(spin) < Math.PI ? 0 : Math.abs(wrapPi(spin));
      const flipLeft = Math.abs(flip) < Math.PI ? 0 : Math.abs(wrapPi(flip));
      // A half-hearted flip (< 180°) that never came round is a crash too:
      // the rider lands on their back/face.
      const flipStub = Math.abs(flip) >= 0.9 && Math.abs(flip) < Math.PI;
      const clean =
        spinLeft <= TRICK_LANDING_TOLERANCE_RAD &&
        flipLeft <= TRICK_FLIP_TOLERANCE_RAD &&
        !flipStub;
      this.landings.push({
        tick,
        airtimeSec: this.airSec,
        spinDeg: Math.round(Math.abs(spin) / (Math.PI * 2)) * 360,
        flipDeg: Math.sign(flip) * Math.round(Math.abs(flip) / (Math.PI * 2)) * 360,
        grabSec: curr.trickGrabSec,
        grab: curr.trickGrabSec > 0 ? curr.trickGrab : 'none',
        clean,
        perfect: clean && spinLeft <= TRICK_PERFECT_RAD && flipLeft <= TRICK_PERFECT_RAD,
        slideSec: 0,
      });
      botched = !clean;
    }
    this.armed = true;
    this.airSec = 0;
    curr.trickSpinRad = 0;
    curr.trickFlipRad = 0;
    curr.trickGrabSec = 0;
    curr.trickGrab = 'none';

    // --- jib boxes: ground trick ---
    const g = curr.groundPoint;
    const sliding = curr.condition === 'RIDING' && this.jibs.some((j) => onJib(j, g.x, g.y, g.z));
    if (sliding) curr.jibSec += dtSec;
    else this.endSlide(curr, tick);
    return botched;
  }

  private endSlide(curr: PlayerState, tick: number): void {
    if (curr.jibSec <= 0) return;
    if (curr.jibSec >= JIB_MIN_SEC && curr.condition === 'RIDING') {
      this.landings.push({
        tick,
        airtimeSec: 0,
        spinDeg: 0,
        flipDeg: 0,
        grabSec: 0,
        grab: 'none',
        clean: true,
        perfect: false,
        slideSec: curr.jibSec,
      });
    }
    curr.jibSec = 0;
  }

  /** Transport took the body: no trick in progress. */
  reset(player: PlayerState): void {
    this.airSec = 0;
    player.trickSpinRad = 0;
    player.trickFlipRad = 0;
    player.trickGrabSec = 0;
    player.trickGrab = 'none';
    player.jibSec = 0;
  }
}

function pickGrab(input: TrickInput): TrickGrab {
  if (input.brake > GRAB_INPUT) return 'method';
  if (input.frontBackWeight < -AXIS_INPUT) return 'nose';
  if (input.frontBackWeight > AXIS_INPUT) return 'tail';
  return 'indy';
}

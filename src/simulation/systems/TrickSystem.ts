import type { PlayerState } from '../state/PlayerState';

/** Airborne spin rate at full steer (rad/s): a 360 needs ~0.9 s of air. */
export const TRICK_SPIN_RATE = 7.2;
/** Spin only starts after this much air: rollers never twist the rider (s). */
const TRICK_MIN_AIR_SEC = 0.25;
/** Landings shorter than this never count as tricks (s). */
const TRICK_LANDING_MIN_AIR_SEC = 0.35;
/** Rotation left over at touchdown that still lands clean (rad, ≈46°). */
export const TRICK_LANDING_TOLERANCE_RAD = 0.8;
/** Grab input threshold. */
const GRAB_INPUT = 0.5;

/** One landed (or botched) jump, drained by the game layer for scoring. */
export interface TrickLanding {
  tick: number;
  airtimeSec: number;
  /** Completed full rotations × 360 (0, 360, 720, …). */
  spinDeg: number;
  grabSec: number;
  clean: boolean;
}

/** Signed remainder of `rad` against whole turns, in [−π, π]. */
export function turnRemainder(rad: number): number {
  const turn = Math.PI * 2;
  return rad - Math.round(rad / turn) * turn;
}

/**
 * Airborne tricks (deterministic, tick-driven): while in the air, steering
 * spins the rider (trickSpinRad) and tuck holds a grab. At touchdown the
 * leftover rotation decides the landing — within tolerance it's a clean
 * trick, otherwise the rider catches an edge and falls. The physical board
 * yaw is never touched: spin is a trick layer on top of the ride.
 */
export class TrickSystem {
  readonly landings: TrickLanding[] = [];
  private airSec = 0;
  /** Spawn drops are not jumps: tricks arm after the first ground contact. */
  private armed = false;

  /** Returns true when this tick is a botched landing (forces a fall). */
  update(
    prev: Readonly<PlayerState>,
    curr: PlayerState,
    input: { steering: number; tuck: number },
    dtSec: number,
    tick: number,
  ): boolean {
    if (!curr.grounded) {
      this.airSec += dtSec;
      if (this.armed && this.airSec > TRICK_MIN_AIR_SEC && curr.condition === 'RIDING') {
        curr.trickSpinRad += input.steering * TRICK_SPIN_RATE * dtSec;
        if (input.tuck > GRAB_INPUT) curr.trickGrabSec += dtSec;
      }
      return false;
    }
    let botched = false;
    if (this.armed && !prev.grounded && this.airSec >= TRICK_LANDING_MIN_AIR_SEC) {
      const spin = curr.trickSpinRad;
      // Under half a turn the rider just straightens out (no trick, no fall).
      const clean =
        Math.abs(spin) < Math.PI || Math.abs(turnRemainder(spin)) <= TRICK_LANDING_TOLERANCE_RAD;
      this.landings.push({
        tick,
        airtimeSec: this.airSec,
        spinDeg: Math.round(Math.abs(spin) / (Math.PI * 2)) * 360,
        grabSec: curr.trickGrabSec,
        clean,
      });
      botched = !clean;
    }
    this.armed = true;
    this.airSec = 0;
    curr.trickSpinRad = 0;
    curr.trickGrabSec = 0;
    return botched;
  }

  /** Transport took the body: no trick in progress. */
  reset(player: PlayerState): void {
    this.airSec = 0;
    player.trickSpinRad = 0;
    player.trickGrabSec = 0;
  }
}

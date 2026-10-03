import type { FallKind } from './riderAnimation';

/**
 * How a fall looks, decided once on the tick the rider goes down from how
 * fast they were going and which way the board had let go: a slow fall is
 * sat down or knelt, a faster one is slammed and spins on the snow as it
 * slides, a fast one tumbles over the board once or twice. Presentation
 * only — the simulation's fall is the same slide whatever it looks like.
 */
export interface FallStyle {
  side: 'toe' | 'heel';
  kind: FallKind;
  /** Whole turns the rider tumbles over the board's long axis (signed: + is
   *  over the toe rail, − over the heel rail — the way they fell). */
  rollTurns: number;
  /** Turns the body spins flat on the snow while it slides (signed). */
  spinTurns: number;
}

/** Below this the board just stops under the rider: sat down / knelt (m/s). */
export const SIT_BELOW_MS = 7;
/** From here the rider goes over the board; from the second, twice (m/s). */
export const TUMBLE_FROM_MS = 15;
export const DOUBLE_TUMBLE_FROM_MS = 23;
/** Spin of a sliding body: none below SIT, up to this many turns by TUMBLE. */
const MAX_SLIDE_SPIN_TURNS = 0.5;

export const NO_FALL: FallStyle = { side: 'heel', kind: 'slam', rollTurns: 0, spinTurns: 0 };

/**
 * @param speedMs horizontal speed just before the fall
 * @param edgeAngleDeg signed edge angle just before it (+ = toe)
 * @param slipAngleDeg signed slip just before it: the way the board was
 *        already swinging is the way the body keeps spinning
 */
export function fallStyleFor(
  speedMs: number,
  edgeAngleDeg: number,
  slipAngleDeg: number,
): FallStyle {
  const side = edgeAngleDeg > 5 ? 'toe' : 'heel';
  const kind: FallKind = speedMs < SIT_BELOW_MS ? 'sit' : 'slam';
  const fallSign = side === 'toe' ? 1 : -1;
  const rollTurns =
    speedMs >= DOUBLE_TUMBLE_FROM_MS ? 2 * fallSign : speedMs >= TUMBLE_FROM_MS ? fallSign : 0;
  const spinShare = Math.max(
    0,
    Math.min(1, (speedMs - SIT_BELOW_MS) / (TUMBLE_FROM_MS - SIT_BELOW_MS)),
  );
  const spinSign = slipAngleDeg === 0 ? fallSign : Math.sign(slipAngleDeg);
  return { side, kind, rollTurns, spinTurns: spinSign * MAX_SLIDE_SPIN_TURNS * spinShare };
}

/** Seconds the leftover spin takes to square up as the rider gets up. */
const SQUARE_UP_SEC = 0.5;

/**
 * The tumble's rotations at a point of the fall: `downShare` is 0..1 through
 * the time on the snow, `upSec` the seconds since getting up began (0 while
 * still down). The body is thrown fastest at the start and settles (ease
 * out); what is left of the spin is turned back as the rider gets up.
 */
export function fallRotations(
  style: Readonly<FallStyle>,
  downShare: number,
  upSec: number,
): { rollRad: number; spinRad: number } {
  const p = Math.max(0, Math.min(1, downShare));
  const thrown = 1 - (1 - p) * (1 - p);
  const up = Math.max(0, Math.min(1, upSec / SQUARE_UP_SEC));
  const squared = 1 - up * up * (3 - 2 * up);
  return {
    // Whole turns: the roll ends upright by itself.
    rollRad: style.rollTurns * Math.PI * 2 * thrown + 0, // + 0: never −0
    spinRad: style.spinTurns * Math.PI * 2 * thrown * squared + 0,
  };
}

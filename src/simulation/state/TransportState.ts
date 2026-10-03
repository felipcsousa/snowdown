/**
 * Player transport state (P7): snowboard physics only applies while RIDING.
 * ON_LIFT follows a chair transform kinematically — no board simulation.
 */
export type TransportStatus = 'RIDING' | 'LIFT_BOARDING' | 'ON_LIFT' | 'DISEMBARKING';

/**
 * What the transport phase means right now — the rider's motion while the
 * transport owns the body. The sim publishes this (with `phaseT`, the progress
 * through the current window) instead of leaving the renderer to re-derive
 * windows from raw numbers: the thresholds below are the contract.
 *
 * Boundaries preserve the renderer's original windows exactly (parity-tested
 * over a dense phase sweep in transportPhase.test.ts): boarding 'seated' opens
 * strictly above BOARD_SIT_FROM (the original test was `phase > 0.84`, so
 * 'step-on' keeps the closed right endpoint at 0.84), 'skate-in' ends strictly
 * below BOARD_SKATE_UNTIL (original `phase < 0.6`), and the unload 'seated'
 * window closes at UNLOAD_SEATED_UNTIL (original `phase < 0.15`).
 */
export type TransportPhaseKind = 'skate-in' | 'step-on' | 'seated' | 'standing' | 'riding';

/** Boarding: the rider skates to the loading line below this phase … */
export const BOARD_SKATE_UNTIL = 0.6;
/** … steps onto the board until this phase, and sits strictly above it. */
export const BOARD_SIT_FROM = 0.84;
/** Getting off: the rider stays seated below this phase, then stands. */
export const UNLOAD_SEATED_UNTIL = 0.15;

export interface TransportState {
  status: TransportStatus;
  /** Lift currently being ridden (or last boarded); null while RIDING. */
  liftId: string | null;
  /** Progress along the lift path while ON_LIFT (0..1); null otherwise. */
  rideProgress: number | null;
  /** 0..1 through the boarding hold or the slide off the chair; 0 otherwise.
   *  The overall gauge — its meaning per status is `phaseKind` + `phaseT`. */
  phase: number;
  /** What `phase` means right now (rider's motion; see TransportPhaseKind). */
  phaseKind: TransportPhaseKind;
  /** Progress 0..1 WITHIN the current `phaseKind`'s window; 0 when riding. */
  phaseT: number;
  /** 0..1 over the last metres of the line while ON_LIFT (the top station is
   *  coming: the rider gets ready to stand); 0 otherwise. */
  arrival: number;
  /** Chair the rider sits on (index into the lift's chair poses); −1 if none. */
  chair: number;
  /** Current cable speed multiplier — ramps toward speedScaleTarget. */
  speedScale: number;
  /** What the dev toggle asked for (1x or 4x); the flip is instant, the
   *  applied scale ramps so the chair visibly accelerates/decelerates. */
  speedScaleTarget: number;
}

export function createTransportState(): TransportState {
  return {
    status: 'RIDING',
    liftId: null,
    rideProgress: null,
    phase: 0,
    phaseKind: 'riding',
    phaseT: 0,
    arrival: 0,
    chair: -1,
    speedScale: 1,
    speedScaleTarget: 1,
  };
}

/**
 * Publishes the meaning of `transport.phase` for its `status`: writes
 * `phaseKind` and `phaseT` (progress through the current kind's window).
 * Pure; the FSM calls it wherever it advances `phase`, so the kind and the
 * within-window progress can never drift from the gauge. `phase` itself is
 * not touched.
 */
export function applyTransportPhase(transport: TransportState): void {
  const phase = transport.phase;
  switch (transport.status) {
    case 'LIFT_BOARDING': {
      if (phase < BOARD_SKATE_UNTIL) {
        transport.phaseKind = 'skate-in';
        transport.phaseT = phase / BOARD_SKATE_UNTIL;
      } else if (phase <= BOARD_SIT_FROM) {
        // Closed right endpoint: the renderer sat the rider strictly above
        // 0.84, so 0.84 itself is still on the board (keeps parity exact).
        transport.phaseKind = 'step-on';
        transport.phaseT = (phase - BOARD_SKATE_UNTIL) / (BOARD_SIT_FROM - BOARD_SKATE_UNTIL);
      } else {
        transport.phaseKind = 'seated';
        transport.phaseT = (phase - BOARD_SIT_FROM) / (1 - BOARD_SIT_FROM);
      }
      break;
    }
    case 'DISEMBARKING': {
      if (phase < UNLOAD_SEATED_UNTIL) {
        transport.phaseKind = 'seated';
        transport.phaseT = phase / UNLOAD_SEATED_UNTIL;
      } else {
        transport.phaseKind = 'standing';
        transport.phaseT = (phase - UNLOAD_SEATED_UNTIL) / (1 - UNLOAD_SEATED_UNTIL);
      }
      break;
    }
    default:
      // ON_LIFT: seated by status (the renderer keeps that check); phase
      // carries no boarding/unloading meaning while riding the rope.
      transport.phaseKind = 'riding';
      transport.phaseT = 0;
  }
}

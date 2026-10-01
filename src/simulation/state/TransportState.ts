/**
 * Player transport state (P7): snowboard physics only applies while RIDING.
 * ON_LIFT follows a chair transform kinematically — no board simulation.
 */
export type TransportStatus = 'RIDING' | 'LIFT_BOARDING' | 'ON_LIFT' | 'DISEMBARKING';

export interface TransportState {
  status: TransportStatus;
  /** Lift currently being ridden (or last boarded); null while RIDING. */
  liftId: string | null;
  /** Progress along the lift path while ON_LIFT (0..1); null otherwise. */
  rideProgress: number | null;
  /** 0..1 through the boarding hold or the slide off the chair; 0 otherwise. */
  phase: number;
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
    chair: -1,
    speedScale: 1,
    speedScaleTarget: 1,
  };
}

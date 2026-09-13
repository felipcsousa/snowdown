/**
 * Player transport state (P7): snowboard physics only applies while RIDING.
 * ON_LIFT follows a chair transform kinematically — no board simulation.
 */
export type TransportStatus = 'RIDING' | 'LIFT_BOARDING' | 'ON_LIFT' | 'DISEMBARKING';

export interface TransportState {
  status: TransportStatus;
  /** Lift currently being ridden (or last boarded); null while RIDING. */
  liftId: string | null;
  /** Dev speed multiplier of the lift cable (1x or 4x). */
  speedScale: number;
}

export function createTransportState(): TransportState {
  return { status: 'RIDING', liftId: null, speedScale: 1 };
}

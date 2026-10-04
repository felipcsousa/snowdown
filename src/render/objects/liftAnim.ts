import type { TransportState } from '../../simulation/state/TransportState';

/**
 * Getting on and off the chair, as the rider's animation sees it
 * (presentation only): the sim publishes what the transport phase means, and
 * this clock turns it into where the two one-shot clips stand — `chair_sit`
 * (waiting at the loading line, looking back for the chair, then sat down by
 * it) and `chair_stand` (forward on the seat as the top comes, then up and
 * gliding off).
 *
 * The sit outlasts the sim's boarding hold on purpose: the chair reaches the
 * loading point as the hold ends, so the rider is still settling onto it while
 * it carries them off.
 */
export interface LiftAnim {
  /** `wait`: at the loading line, looking back for the chair. `sit`: taken by
   *  the seat. `ready`: the top is coming. `stand`: up and off the chair. */
  kind: 'wait' | 'sit' | 'ready' | 'stand';
  /** Progress 0..1 through that part. */
  t: number;
}

/** Sitting down takes this long from the moment the seat arrives (s). */
export const SIT_SEC = 0.75;
/** Standing up and finding the board again (s). */
export const STAND_SEC = 0.9;

export class LiftAnimClock {
  /** Seconds into the sit; < 0 when no sit is in progress. */
  private sitSec = -1;
  private standSec = -1;
  private readonly out: LiftAnim = { kind: 'wait', t: 0 };

  /** Where the chair clips stand this frame; null when neither plays. */
  update(transport: Readonly<TransportState>, dtSec: number): LiftAnim | null {
    switch (transport.status) {
      case 'LIFT_BOARDING':
        this.standSec = -1;
        if (transport.phaseKind === 'step-on') {
          this.sitSec = -1;
          return this.at('wait', transport.phaseT);
        }
        if (transport.phaseKind !== 'seated') {
          this.sitSec = -1;
          return null;
        }
        this.sitSec = Math.max(0, this.sitSec) + dtSec;
        return this.at('sit', this.sitSec / SIT_SEC);
      case 'ON_LIFT':
        this.standSec = -1;
        if (this.sitSec >= 0 && this.sitSec < SIT_SEC) {
          this.sitSec += dtSec;
          return this.at('sit', this.sitSec / SIT_SEC);
        }
        this.sitSec = -1;
        return transport.arrival > 0 ? this.at('ready', transport.arrival) : null;
      case 'DISEMBARKING':
        this.sitSec = -1;
        this.standSec = Math.max(0, this.standSec) + dtSec;
        return this.standSec < STAND_SEC ? this.at('stand', this.standSec / STAND_SEC) : null;
      default:
        this.sitSec = -1;
        this.standSec = -1;
        return null;
    }
  }

  private at(kind: LiftAnim['kind'], t: number): LiftAnim {
    this.out.kind = kind;
    this.out.t = Math.max(0, Math.min(1, t));
    return this.out;
  }
}

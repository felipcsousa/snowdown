import { overcastTimeOfDay, timeOfDayAt, type TimeOfDay } from './timeOfDay';

/**
 * The vacation day as light (presentation only). The day moves in steps (a
 * chair ride, a night's sleep), the light moves between them without a cut:
 * during a lift ride it follows the ride's progress, otherwise it eases to
 * the new hour over a few seconds.
 *
 * The sky's environment map is costly to rebake, so it is redone once per
 * step — at the cut of a warp, or mid-ride while the rider only watches —
 * and never per frame.
 */
export interface DayLightTarget {
  /** Applies the light; `environment` (when given) also rebakes the sky's
   *  environment map from that light. */
  setTimeOfDay(tod: TimeOfDay, environment: TimeOfDay | null): void;
}

/** Seconds an off-lift change of hour takes to settle. */
const SETTLE_SEC = 6;
/** Ride progress at which the environment is rebaked for the hour ahead. */
const RIDE_BAKE_AT = 0.5;

export class DayLight {
  /** Day fraction on screen, the one it left and the one it is heading to. */
  private shown: number;
  private from: number;
  private target: number;
  /** Day fraction the environment map was last baked for. */
  private baked: number;
  private settleSec = SETTLE_SEC;
  /** 0..1: how closed the sky is today (weather). */
  private overcast = 0;

  constructor(
    private readonly renderer: DayLightTarget,
    dayFraction: number,
    overcast = 0,
  ) {
    this.shown = this.from = this.target = this.baked = dayFraction;
    this.overcast = overcast;
    const tod = this.look(dayFraction);
    renderer.setTimeOfDay(tod, tod);
  }

  /** The weather changed (a new day): a cut, like waking up. */
  setOvercast(overcast: number): void {
    if (overcast === this.overcast) return;
    this.overcast = overcast;
    this.bake();
  }

  /** The light of a point of the day under today's sky. */
  private look(dayFraction: number): TimeOfDay {
    return overcastTimeOfDay(timeOfDayAt(dayFraction), this.overcast);
  }

  /** The day moved by a cut (a warp, waking up): the environment is rebaked
   *  right away, hidden by the cut itself, and the light eases after it. */
  cutTo(dayFraction: number): void {
    if (dayFraction === this.target) return;
    this.retarget(dayFraction);
    this.bake();
  }

  /**
   * Per frame. `dayFraction` is where the day is now. `rideProgress` is the
   * lift ride's 0..1 while one is under way (the light then follows the ride
   * toward `rideTarget`, the hour the ride will end at), null otherwise.
   */
  update(
    dtSec: number,
    dayFraction: number,
    rideProgress: number | null,
    rideTarget: number,
  ): void {
    let next: number;
    if (rideProgress !== null) {
      if (rideTarget !== this.target) this.retarget(rideTarget);
      next = this.from + (this.target - this.from) * smooth(rideProgress);
      this.settleSec = SETTLE_SEC;
      if (rideProgress >= RIDE_BAKE_AT && this.baked !== this.target) this.bake();
    } else {
      if (dayFraction !== this.target) this.retarget(dayFraction);
      if (this.shown === this.target) return;
      this.settleSec = Math.min(SETTLE_SEC, this.settleSec + dtSec);
      const t = this.settleSec / SETTLE_SEC;
      next = t >= 1 ? this.target : this.from + (this.target - this.from) * smooth(t);
    }
    if (next === this.shown) return;
    this.shown = next;
    const settled = next === this.target && this.baked !== this.target;
    if (settled) this.baked = this.target;
    this.renderer.setTimeOfDay(this.look(next), settled ? this.look(this.target) : null);
  }

  private retarget(dayFraction: number): void {
    this.from = this.shown;
    this.target = dayFraction;
    this.settleSec = 0;
  }

  private bake(): void {
    this.baked = this.target;
    this.renderer.setTimeOfDay(this.look(this.shown), this.look(this.target));
  }
}

function smooth(t: number): number {
  const c = Math.max(0, Math.min(1, t));
  return c * c * (3 - 2 * c);
}

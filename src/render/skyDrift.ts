/**
 * The sky between two chairs (presentation only). The day's light moves on
 * the lifts; the weather does not wait for them: while the rider is out on
 * the mountain it creeps toward what the next chair would bring — a front
 * comes in, the snowfall thickens, the mist thins — and the ride up then
 * finishes the step in front of the rider's eyes.
 *
 * It only ever runs AHEAD of the clock, inside the step to the next chair,
 * so the weather never goes back and the lift never undoes it. Nothing is
 * saved: a reload starts the step again from the clock's hour.
 */

/** Share of the step to the next chair the sky may cover on its own. */
export const DRIFT_SHARE = 0.85;
/** Seconds out on the mountain it takes to cover it. */
export const DRIFT_SEC = 240;

export class SkyDrift {
  /** 0..DRIFT_SHARE of the step to the next chair. */
  private share = 0;
  /** The clock's hour the step started from (a new one starts it again). */
  private from = Number.NaN;

  /**
   * Per frame. `dayFraction` is the clock's hour; `active` is true while the
   * rider is out on the mountain (not on a lift, where the ride itself
   * moves the sky).
   */
  advance(dtSec: number, dayFraction: number, active: boolean): void {
    if (dayFraction !== this.from) {
      this.from = dayFraction;
      this.share = 0;
    }
    if (active) this.share = Math.min(DRIFT_SHARE, this.share + (dtSec / DRIFT_SEC) * DRIFT_SHARE);
  }

  /**
   * Where the sky is, given where the light is (`lightFraction`: the clock's
   * hour, or further along during a lift ride) and where the next chair
   * takes the day (`nextFraction`).
   */
  at(lightFraction: number, dayFraction: number, nextFraction: number): number {
    const drifted = dayFraction + (nextFraction - dayFraction) * this.share;
    return Math.max(lightFraction, Math.min(nextFraction, drifted));
  }
}

/**
 * How hard the ride up fast-forwards the sky (0..1) at `rideProgress` 0..1:
 * nothing while the chair leaves and arrives at the stations, full in
 * between.
 */
export function rideTimeLapse(rideProgress: number): number {
  const p = Math.max(0, Math.min(1, rideProgress));
  const up = Math.min(1, p / 0.2);
  const down = Math.min(1, (1 - p) / 0.2);
  const k = Math.min(up, down);
  return k * k * (3 - 2 * k);
}

import { hazedTimeOfDay, overcastTimeOfDay, timeOfDayAt, type TimeOfDay } from './timeOfDay';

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
  /** Applies the light (every frame of a blend; no environment work). */
  setTimeOfDay(tod: TimeOfDay): void;
  /** Rebakes the sky's environment map from that light (once per step). */
  bakeEnvironment(tod: TimeOfDay): void;
}

/** Seconds an off-lift change of hour takes to settle. */
const SETTLE_SEC = 6;
/** Ride progress at which the environment is rebaked for the hour ahead. */
const RIDE_BAKE_AT = 0.5;
/** Day fraction standing in for a pinned preset: the points timeOfDayAt()
 *  holds exactly (morning opens the day, day holds noon, golden ends it), so
 *  a pinned look re-anchors the schedule at a position that renders as it. */
const PINNED_FRACTION: Record<TimeOfDay['id'], number> = { morning: 0, day: 0.5, golden: 1 };

/** The sky at a point of the day: how closed it is (0..1) and how thick the
 *  air below it is (0..1 — falling snow, mist). */
export interface SkyCover {
  overcast: number;
  haze: number;
}

/** The sky's cover: one value for the whole day, or the day's own curve. */
export type Overcast = number | ((dayFraction: number) => SkyCover);

function overcastFn(overcast: Overcast): (dayFraction: number) => SkyCover {
  if (typeof overcast !== 'number') return overcast;
  const cover = { overcast, haze: 0 };
  return () => cover;
}

export class DayLight {
  /** What the cover was last set to (a new day brings a new one). */
  private overcast: Overcast;
  /** Day fraction on screen, the one it left and the one it is heading to. */
  private shown: number;
  private from: number;
  private target: number;
  /** Day fraction the environment map was last baked for. */
  private baked: number;
  private settleSec = SETTLE_SEC;
  /** The sky at a point of today (weather). */
  private overcastAt: (dayFraction: number) => SkyCover;
  /** The look the player pinned, holding the schedule; null otherwise. */
  private pinned: TimeOfDay | null = null;

  constructor(
    private readonly renderer: DayLightTarget,
    dayFraction: number,
    overcast: Overcast = 0,
  ) {
    this.shown = this.from = this.target = this.baked = dayFraction;
    this.overcast = overcast;
    this.overcastAt = overcastFn(overcast);
    const tod = this.look(dayFraction);
    renderer.setTimeOfDay(tod);
    renderer.bakeEnvironment(tod);
  }

  /** The day fraction on screen: what moves with the light (the weather)
   *  reads the same point of the day, so sky, air and ground change together. */
  get shownFraction(): number {
    return this.shown;
  }

  /**
   * The sky moved on its own while the light stood still (the weather
   * drifting between chairs): the same hour is applied again under the new
   * cover. No environment work — the next chair ride rebakes it, while the
   * rider only watches.
   */
  refresh(): void {
    if (this.pinned) return;
    this.renderer.setTimeOfDay(this.look(this.shown));
  }

  /** The weather changed (a new day): a cut, like waking up. */
  setOvercast(overcast: Overcast): void {
    if (overcast === this.overcast) return;
    this.overcast = overcast;
    this.overcastAt = overcastFn(overcast);
    this.pinned = null;
    this.bake();
  }

  /** The light of a point of the day under today's sky. */
  private look(dayFraction: number): TimeOfDay {
    if (this.pinned) return this.pinned;
    const sky = this.overcastAt(dayFraction);
    return hazedTimeOfDay(overcastTimeOfDay(timeOfDayAt(dayFraction), sky.overcast), sky.haze);
  }

  /**
   * The player pinned the light (T): apply it at once and hold it. The
   * schedule pauses; shown/target re-anchor on the pinned look so the next
   * retarget — a chair ride or a change of weather — eases from reality
   * instead of popping back to the clock's hour.
   */
  pin(tod: TimeOfDay): void {
    this.pinned = tod;
    this.shown = this.from = this.target = this.baked = PINNED_FRACTION[tod.id];
    this.renderer.setTimeOfDay(tod);
    this.renderer.bakeEnvironment(tod);
  }

  /** The day moved by a cut (a warp, waking up): the environment is rebaked
   *  right away, hidden by the cut itself, and the light eases after it. */
  cutTo(dayFraction: number): void {
    this.pinned = null;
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
    if (this.pinned) {
      // Held: a chair ride is the retarget event that ends the pin (the
      // day's own clock advancing does not — the schedule stays paused).
      if (rideProgress === null) return;
      this.pinned = null;
    }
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
    this.renderer.setTimeOfDay(this.look(next));
    if (settled) this.renderer.bakeEnvironment(this.look(this.target));
  }

  private retarget(dayFraction: number): void {
    this.from = this.shown;
    this.target = dayFraction;
    this.settleSec = 0;
  }

  private bake(): void {
    this.baked = this.target;
    this.renderer.setTimeOfDay(this.look(this.shown));
    this.renderer.bakeEnvironment(this.look(this.target));
  }
}

function smooth(t: number): number {
  const c = Math.max(0, Math.min(1, t));
  return c * c * (3 - 2 * c);
}

import { Rng } from '../../../simulation/Rng';
import { smoothstep01 } from '../../../simulation/math';
import type { XZ } from '../../../simulation/mountain/pinepeak/pinepeakLayout';
import { CrowdTrack, type TrackSample } from './crowdTrack';
import { easeToward, leftOfTravel, pushCycle, stopSpeed, type Gait } from './crowdMotion';
import { skateSurge, type RiderMode } from './pinepeakLiftTraffic';

/**
 * Getting off at the top (presentation only): a rider leaves the chair at the
 * unloading point, slides out through the chute, stops a few metres on to
 * strap the back foot in, and rides away. Where the way down joins a piste
 * the crowd hands them over to that piste's traffic; where it does not, they
 * disappear at the end of the track — but only once nobody can see it happen,
 * and wait by the side until then.
 *
 * Pure, like pinepeakLiftTraffic: pinepeakCrowd poses the figures from the
 * `x / z / dir / mode` written here.
 */

export interface DepartureWay {
  /** Strap-in area → down the hill, as plain waypoints (layouts are static
   *  data; the live CrowdTrack is compiled where it is used). */
  path: readonly XZ[];
  weight: number;
  /** Where the way ends on a piste: that lift's traffic takes the rider over
   *  `s` metres down the piste's route. */
  join?: { liftId: string; pisteId: string; s: number };
}

export interface DepartureLayout {
  liftId: string;
  /** Unloading point → out of the chute → the strap-in area, as plain
   *  waypoints — see DepartureWay.path. */
  chutePath: readonly XZ[];
  /** Unit vector across the strap-in area: riders spread along it. */
  spread: XZ;
  ways: readonly DepartureWay[];
  /** Riders this top station shows at once. */
  capacity: number;
}

/** A layout with its tracks compiled for the runtime. */
export interface CompiledWay extends Omit<DepartureWay, 'path'> {
  track: CrowdTrack;
}
export interface CompiledLayout extends Omit<DepartureLayout, 'chutePath' | 'ways'> {
  chute: CrowdTrack;
  ways: readonly CompiledWay[];
}

export interface DepartRider {
  readonly id: number;
  phase: 'idle' | 'chute' | 'strap' | 'leave' | 'park';
  way: number;
  /** Metres along the chute, then along the way down. */
  s: number;
  speed: number;
  cruise: number;
  /** Own place in the strap-in area: sideways (m) and short of its middle (m). */
  spot: number;
  back: number;
  /** Which end of the chair they sat on: a pair leaves it side by side (m). */
  lane: number;
  timer: number;
  /** Whatever the caller needs to recognise the rider (jacket, board…). */
  tag: number;
  // --- pose ---
  x: number;
  z: number;
  dirX: number;
  dirZ: number;
  mode: RiderMode;
  push: number;
}

export interface DepartEnv {
  /** Can a rider at (x, z) vanish without anyone seeing it? */
  unseen(x: number, z: number): boolean;
}

/** This top's own skate tuning (the queue below the lift runs a shade faster):
 *  cruising speed out of the chute (m/s) and the push of the way down (m/s²). */
const SKATE_MS = 2.3;
const ACCEL = 1.8;
/** Drawing to a halt at the strap-in spot: the stop-distance decel (m/s²),
 *  the hardest brake on the chute (m/s²) and the creep it is raised by (m/s,
 *  so arriving still reads as motion). */
const CHUTE_STOP_DECEL = 1.2;
const CHUTE_BRAKE = 3;
const CHUTE_CREEP_MS = 0.1;
/** Push cadence on the chute (cycles/s): fixed, unlike the queue's. */
const CHUTE_PUSH_RATE = 0.9;
/** The chute's gait, as shared `crowdMotion` reads it. */
const CHUTE_GAIT: Gait = { accel: ACCEL, decel: CHUTE_BRAKE };
/** Strapping the back foot in takes this long (s). */
const STRAP_SEC: readonly [number, number] = [4, 9];
/** Riders seeded at the top leave this far apart (s). */
const SEED_EVERY_SEC = 7;

export class LiftDepartures {
  readonly riders: DepartRider[] = [];
  readonly layout: CompiledLayout;
  private readonly rng: Rng;
  private readonly sample: TrackSample = { x: 0, z: 0, tx: 0, tz: 1 };
  private readonly sampleA: TrackSample = { x: 0, z: 0, tx: 0, tz: 1 };
  private readonly sampleB: TrackSample = { x: 0, z: 0, tx: 0, tz: 1 };
  private readonly done: DepartRider[] = [];
  private readonly totalWeight: number;
  /** Scratch for leftOfTravel (see crowdMotion). */
  private readonly left = { x: 0, z: 0 };

  constructor(layout: DepartureLayout, seed: number) {
    this.layout = {
      ...layout,
      chute: new CrowdTrack(layout.chutePath),
      ways: layout.ways.map((w) => ({ ...w, track: new CrowdTrack(w.path) })),
    };
    this.rng = new Rng(seed);
    this.totalWeight = layout.ways.reduce((sum, w) => sum + w.weight, 0);
    for (let id = 0; id < layout.capacity; id++) {
      this.riders.push({
        id,
        phase: 'idle',
        way: 0,
        s: 0,
        speed: 0,
        cruise: 9,
        spot: 0,
        back: 0,
        lane: 0,
        timer: 0,
        tag: 0,
        x: 0,
        z: 0,
        dirX: 0,
        dirZ: 1,
        mode: 'wait',
        push: 0,
      });
    }
  }

  /**
   * Someone just got off a chair. Returns the rider that takes over, or null
   * when the top is full (the passenger then simply is not shown).
   */
  release(tag: number, side: number): DepartRider | null {
    const r = this.riders.find((o) => o.phase === 'idle');
    if (!r) return null;
    r.phase = 'chute';
    r.s = 0;
    r.speed = 1.2;
    // (Lanes count to the left of travel; seat sides to the right.)
    r.lane = -side * 0.55;
    r.cruise = this.rng.range(7, 12);
    r.tag = tag;
    r.push = this.rng.next();
    // A pair keeps its sides; everyone else finds a gap.
    r.spot = side * 1.3 + this.rng.range(-2.6, 2.6);
    r.back = this.rng.range(0, 3.5);
    let pick = this.rng.next() * this.totalWeight;
    r.way = this.layout.ways.length - 1;
    for (let i = 0; i < this.layout.ways.length; i++) {
      pick -= this.layout.ways[i]!.weight;
      if (pick <= 0) {
        r.way = i;
        break;
      }
    }
    this.place(r);
    return r;
  }

  /**
   * Starts the session with `count` riders already strapping in at the top
   * (tags 0..7 in turn), so the station is not deserted before the first
   * chair arrives.
   */
  seed(count: number): void {
    for (let i = 0; i < count; i++) {
      const r = this.release(this.rng.int(0, 7), i % 2 === 0 ? 1 : -1);
      if (!r) return;
      r.phase = 'strap';
      r.s = this.layout.chute.length - r.back;
      r.speed = 0;
      // They set off one after the other over the first while.
      r.timer = 2 + i * SEED_EVERY_SEC + this.rng.range(0, 3);
      this.place(r);
    }
  }

  /**
   * Advances everyone. Returns the riders that reached the end of their way
   * down this step, still posed there: the caller may hand them over to the
   * piste traffic (and must then call `retire`), or leave them to vanish.
   */
  step(dt: number, env: DepartEnv): readonly DepartRider[] {
    const { chute, ways } = this.layout;
    this.done.length = 0;
    for (const r of this.riders) {
      if (r.phase === 'idle') continue;
      if (r.phase === 'chute') {
        const stop = chute.length - r.back;
        const room = stop - r.s;
        const target = Math.min(SKATE_MS, stopSpeed(room, CHUTE_STOP_DECEL) + CHUTE_CREEP_MS);
        r.speed = easeToward(r.speed, target, CHUTE_GAIT, dt);
        r.push = pushCycle(r.push, CHUTE_PUSH_RATE, dt);
        r.s = Math.min(stop, r.s + r.speed * dt * skateSurge(r.push));
        if (room < 0.05) {
          r.phase = 'strap';
          r.speed = 0;
          r.timer = this.rng.range(STRAP_SEC[0], STRAP_SEC[1]);
        }
      } else if (r.phase === 'strap') {
        r.timer -= dt;
        if (r.timer <= 0) {
          r.phase = 'leave';
          r.s = 0;
        }
      } else if (r.phase === 'leave') {
        const track = ways[r.way]!.track;
        r.speed = Math.min(r.cruise, r.speed + ACCEL * dt);
        r.s += r.speed * dt;
        if (r.s >= track.length) {
          r.s = track.length;
          r.phase = 'park';
          this.place(r);
          this.done.push(r);
          continue;
        }
      } else if (env.unseen(r.x, r.z)) {
        // Parked at the end of the way down until nobody is looking.
        this.retire(r);
        continue;
      } else r.speed = Math.max(0, r.speed - 4 * dt);
      this.place(r);
    }
    return this.done;
  }

  /** Takes a rider off the hill (handed over, or gone unseen). */
  retire(r: DepartRider): void {
    r.phase = 'idle';
    r.speed = 0;
  }

  private place(r: DepartRider): void {
    const { chute, spread, ways } = this.layout;
    const p = this.sample;
    if (r.phase === 'chute' || r.phase === 'strap') {
      chute.sample(r.s, p);
      // Fans out to its own spot over the last metres of the chute.
      const k = smoothstep01(r.s, chute.length - 12, chute.length - 4);
      // Until then side by side, as they sat.
      const beside = r.lane * (1 - k);
      const left = leftOfTravel(p.tx, p.tz, this.left);
      r.x = p.x + spread.x * r.spot * k + left.x * beside;
      r.z = p.z + spread.z * r.spot * k + left.z * beside;
      r.dirX = p.tx;
      r.dirZ = p.tz;
      r.mode = r.phase === 'strap' || r.speed === 0 ? 'wait' : 'skate';
      return;
    }
    const track = ways[r.way]!.track;
    track.sample(r.s, p);
    // Rides back in from its spot to the line over the first metres.
    const k = smoothstep01(1 - r.s / 25, 0, 1);
    const start = chute.sample(chute.length - r.back, this.sampleA);
    const from = track.sample(0, this.sampleB);
    const offX = start.x + spread.x * r.spot - from.x;
    const offZ = start.z + spread.z * r.spot - from.z;
    r.x = p.x + offX * k;
    r.z = p.z + offZ * k;
    r.dirX = p.tx;
    r.dirZ = p.tz;
    r.mode = r.speed < 0.05 ? 'wait' : 'ride';
  }
}

import { Rng } from '../../../simulation/Rng';
import { clamp01, smoothstep01 } from '../../../simulation/math';
import type { XZ } from '../../../simulation/mountain/pinepeak/pinepeakLayout';
import { CrowdTrack, type TrackSample } from './crowdTrack';
import { easeToward, leftOfTravel, pushCycle, stopSpeed, type Gait } from './crowdMotion';

/**
 * The other riders of a lift base (presentation only — they never collide,
 * score or touch the simulation): they come down a piste in linked turns,
 * coast across the flat, skate into the queue maze, shuffle forward as the
 * line moves, slide to the loading line and take a chair. Whoever boards is
 * recycled as a new rider at the top, so the mountain never empties.
 *
 * They are not all the same rider. Beginners side-slip slowly in short
 * skidded turns and sit down in the snow now and then; intermediates link
 * turns and try the odd spin; the good ones carve fast, pop grabs and 360s
 * off the flat and usually ride away from them. And they all keep a radar on
 * the player: whoever would cross the player's line drifts aside, or brakes.
 *
 * Everything is one-dimensional: a rider is a distance still to go (`toGo`)
 * along an approach track and then the shared maze track, and keeps a gap to
 * whoever is ahead. No three.js here — pinepeakCrowd poses the figures from
 * the `x / z / dir / mode` this module writes.
 */

export interface TrafficRoute {
  /** Spawn point (up the piste) → maze entry, as plain waypoints: layouts
   *  are static data (baked in the worker and cloned to the main thread);
   *  the live CrowdTrack is compiled where it is used. */
  path: readonly XZ[];
  /** Track distance where the piste ends: turns before it, a straight coast after. */
  rideEnd: number;
  /** Widest half-swing of the turns on the piste part (m). */
  weaveM: number;
  /** Relative share of the arrivals. */
  weight: number;
  /** The piste this route comes down (riders leaving a top station join it). */
  pisteId?: string;
  /**
   * How far a rider may stray either side of the track on the piste part (m),
   * sampled every `REACH_STEP_M` from the start: the corridor narrows beside a
   * jump, a box or a fence. Missing: `weaveM` everywhere.
   */
  reach?: ArrayLike<number>;
  /** Middle of that corridor off the track (m, + = left of travel), same
   *  sampling: it steps aside where a jump lane takes one side of the piste. */
  shift?: ArrayLike<number>;
  /** Share of beginners / intermediates / experts who pick this piste. */
  mix?: readonly [number, number, number];
  /** The run-in is a gentle cat-track: nobody coasts slower than this (m/s). */
  glideMs?: number;
}

/** Sampling step of `TrafficRoute.reach` (m). */
export const REACH_STEP_M = 4;

/** 0 beginner, 1 intermediate, 2 expert. */
export type Skill = 0 | 1 | 2;

export interface TrafficLayout {
  liftId: string;
  routes: readonly TrafficRoute[];
  /** Maze entry → wait line (riders stand on it one behind the other), as
   *  plain waypoints — see TrafficRoute.path. */
  mazePath: readonly XZ[];
  /** Loading point of the lane; the maze ends at the wait spot beside it. */
  load: XZ;
  /** Unit direction the chairs leave in. A pair waits one behind the other
   *  along it, beside the lane. */
  loadAhead: XZ;
  /** Unit vector across the lane, pen → lane: on the loading line the pair
   *  stands side by side along it. */
  across: XZ;
  /** Riders in circulation (queue + arrivals + the ones about to respawn). */
  population: number;
  /** Chance that whoever waits at the line goes for the next chair. */
  boardChance: number;
}

/** A layout with its tracks compiled for the runtime. */
export interface CompiledRoute extends Omit<TrafficRoute, 'path'> {
  track: CrowdTrack;
}
export interface CompiledLayout extends Omit<TrafficLayout, 'mazePath' | 'routes'> {
  maze: CrowdTrack;
  routes: readonly CompiledRoute[];
}

export function compileTrafficLayout(layout: TrafficLayout): CompiledLayout {
  return {
    ...layout,
    maze: new CrowdTrack(layout.mazePath),
    routes: layout.routes.map((r) => ({ ...r, track: new CrowdTrack(r.path) })),
  };
}

export type RiderMode = 'ride' | 'coast' | 'skate' | 'wait' | 'fall' | 'air';

export interface TrafficRider {
  readonly id: number;
  phase: 'away' | 'approach' | 'maze' | 'load';
  route: number;
  /** Metres to the wait spot along the track; negative on the way to the loading line. */
  toGo: number;
  speed: number;
  /** Own cruising speed on the piste (m/s). */
  cruise: number;
  weaveLenM: number;
  weavePhase: number;
  /** Share of the route's `weaveM` this rider swings (0..1). */
  weaveAmp: number;
  /** Side of the lane at the gate: 0 alone in the middle, ±1 one of a pair. */
  side: -1 | 0 | 1;
  /** Rider id this one stands beside at the gate (−1: nobody). */
  partner: number;
  /** Rider id this one came down the piste with (−1: alone). */
  buddy: number;
  /** Seconds until an `away` rider drops in again. */
  timer: number;
  skill: Skill;
  /** Sideways drift away from the player (m, + = left of travel) and its rate. */
  dodge: number;
  dodgeRate: number;
  /** 0..1 how far the rider has dropped their turns to hold a line past the player. */
  calm: number;
  /** Seconds since the rider went down (−1: on their feet); see `fallStage`. */
  fallT: number;
  /** Caught the toe edge (pitched forward) rather than sat back. */
  fallToe: boolean;
  /** Went down slowly on the heel side: sat down behind the board. */
  fallSit: boolean;
  /** How long this rider stays down before getting up (s). */
  fallLie: number;
  /** Seconds into a hop (−1: on the snow) and how long it lasts. */
  airT: number;
  airDur: number;
  airHeight: number;
  /** Full turns spun during the hop, signed. */
  airTurns: number;
  grab: boolean;
  // --- pose, rewritten by every step ---
  x: number;
  z: number;
  dirX: number;
  dirZ: number;
  mode: RiderMode;
  /** Turn being carved, −1..1 (+ = toward the left of travel). */
  carve: number;
  /** 0..1 how hard the rider is scrubbing speed. */
  brake: number;
  /** Skate cycle 0..1 (0..0.55 the boot pushes on the snow). */
  push: number;
  /** Height over the snow (m) and spin (rad) of a hop in progress. */
  airY: number;
  spin: number;
}

/** Where the player is, for the riders' radar. */
export interface TrafficPlayer {
  x: number;
  z: number;
}

export interface TrafficEnv {
  /** A chair crossed the loading point since the last step. */
  chairAtLoad: boolean;
  /** The player is at the gate: nobody boards or steps up meanwhile. */
  hold: boolean;
  /** The chair at the loading point is the player's: whoever stands on the
   *  loading line (one rider, or a pair) gets on with them, whatever `hold`
   *  says. */
  share?: boolean;
  /** The player has just started boarding: with the loading line empty, the
   *  rider standing ready at the front of the maze steps up to go with them. */
  invite?: boolean;
  /** May a rider drop in at the top of this route right now (out of sight)? */
  /** `s` is how far down the route (m): 0 is its top, where riders normally
   *  drop in; when that is being watched they join further down instead. */
  canSpawn(route: number, s: number): boolean;
  /** The player, when near enough to matter: riders steer round them. */
  player?: TrafficPlayer;
}

/** A rider plus what only the traffic itself needs to know about them. */
interface Rider extends TrafficRider {
  /** Reaction delay left before a stopped rider follows the line (s; <0 idle). */
  react: number;
  /** Route a pending buddy must take (−1: free choice). */
  forcedRoute: number;
  /** Has settled whether to pair up at the gate. */
  decided: boolean;
  /** Side committed to passing the player on (0: not passing). */
  passing: number;
}

export interface BoardedRider {
  id: number;
  side: -1 | 0 | 1;
}

/** Queue order: nearest the gate first, id as the tiebreak. */
const byToGo = (a: TrafficRider, b: TrafficRider): number => a.toGo - b.toGo || a.id - b.id;

/** Riders per piste who start the session just below its top. */
const TOP_STARTERS = 3;
/** The first of them is this far below the top — on the open snow before the
 *  start gate, in plain view from the summit — and the next ones follow (m). */
const STARTER_FIRST_M = 14;
const STARTER_GAP_M = 34;
/** Tries at finding an unwatched stretch for a rider to join the piste on. */
const JOIN_TRIES = 3;
/** Longest queue a base starts with: the rest are out riding. */
const QUEUE_AT_START = 9;
/** Nose-to-nose spacing in the queue (a 1.8 m board and a little air). */
export const QUEUE_GAP_M = 1.95;
/** A stopped rider only moves again once this much room has opened ahead. */
const START_GAP_M = 0.7;
const SKATE_MS = 2.4;
const MAZE_MS = 1.25;
const LOAD_MS = 1.0;
/** The last metres before the maze are always skated. */
const SKATE_RUN_M = 20;
/** Approaches merge into one line this far before the maze entry. */
const MERGE_ZONE_M = 14;
/** The queue's own gait (m/s²): this module's tuning, gentler than the top
 *  stations' chute but brisker than a stroll. */
const ACCEL = 1.6;
const DECEL = 3.2;
const STOP_DECEL = 1.4;
/** Skate cadence standing still, and its rise per m/s of speed (cycles/s). */
const PUSH_RATE = 0.7;
const PUSH_RATE_PER_MS = 0.25;
/** Gentlest coast across the flat (m/s²): snow friction on a waxed base. */
const COAST_DECEL = 0.45;
/** Half the lane width a pair spreads to at the gate (m). */
const PAIR_OFFSET_M = 0.55;
/** The leader decides whether it pairs up this far from the wait line (m). */
const PAIR_DECIDE_M = 5;
/** Closer than this to its stop a rider is simply there (m). */
const STOP_SLACK_M = 0.002;
/** Below this speed a strapped-in rider has to skate (m/s). */
const GLIDE_MIN_MS = 3;
const TAU = Math.PI * 2;
/** The turns fade out over this distance before the piste ends (m). */
const WEAVE_FADE_M = 50;
/** No falls or tricks this close to the end of the piste (m). */
const CALM_M = 70;
/** Sideways room a rider keeps on the run-in, and none near the portal (m). */
const RUN_IN_REACH_M = 2.5;
/** Share of the population that starts standing in the queue. */
const QUEUE_START_SHARE = 0.55;
/** Share of the rest already out riding when the session opens. */
const RIDING_START_SHARE = 0.8;

/** Cruising speed (m/s), turn length (m) and swing share by skill. */
const SKILL = [
  { cruise: [4.2, 6.2], turn: [15, 22], swing: [0.5, 0.85] },
  { cruise: [8, 11.5], turn: [30, 46], swing: [0.45, 1] },
  { cruise: [12, 15.5], turn: [44, 62], swing: [0.6, 1] },
] as const;
/** Falls per second of riding, by skill. */
const FALL_RATE = [1 / 38, 1 / 260, 1 / 700];
/** Trick attempts per second of riding, by skill, and how often they go wrong. */
const TRICK_RATE = [0, 1 / 34, 1 / 13];
const TRICK_FAIL = [1, 0.3, 0.07];
const DEFAULT_MIX: readonly [number, number, number] = [0.25, 0.5, 0.25];

/** Going down (s) and getting up (s): the clip lengths. */
export const FALL_SEC = 0.7;
export const RECOVER_SEC = 1.2;
/** A heel-side fall slower than this is sat down rather than slammed (m/s). */
const SIT_FALL_BELOW_MS = 7;

/**
 * Where a fall is `t` seconds in, for a rider who lies `lie` seconds: which
 * clip plays and how far through it (0..1). Once up, it is over.
 */
export function fallStage(
  t: number,
  lie: number,
): { stage: 'fall' | 'recover' | 'done'; progress: number } {
  if (t < FALL_SEC + lie) return { stage: 'fall', progress: Math.min(1, t / FALL_SEC) };
  const up = t - FALL_SEC - lie;
  if (up < RECOVER_SEC) return { stage: 'recover', progress: up / RECOVER_SEC };
  return { stage: 'done', progress: 1 };
}

/** The radar: how far ahead (plus a second or so of travel) and behind a
 *  rider minds the player, the berth they give, and how fast they drift. */
const RADAR_AHEAD_M = 12;
const RADAR_AHEAD_SEC = 3;
const RADAR_BEHIND_M = 4;
const RADAR_SIDE_M = 7;
const BERTH_M = 4.2;
const DODGE_RATE = 2.2;
const DODGE_MAX_MS = 4.5;

/** The queue's gait, as shared `crowdMotion` reads it. */
const TRAFFIC_GAIT: Gait = { accel: ACCEL, decel: DECEL };

/** Share of the skate cycle with the boot on the snow. */
export const SKATE_PUSH_SHARE = 0.55;

/**
 * How much ground a skating rider covers at `push` (0..1 through the cycle),
 * relative to their average: a surge while the boot drives, a glide after.
 */
export function skateSurge(push: number): number {
  const onSnow = push < SKATE_PUSH_SHARE ? Math.sin((Math.PI * push) / SKATE_PUSH_SHARE) : 0;
  return 0.75 + 0.65 * onSnow * onSnow;
}

/** What the movement math reads from a route (the compiled view of
 *  TrafficRoute — see compileTrafficLayout). */
export interface RouteTrack {
  track: CrowdTrack;
  rideEnd: number;
  weaveM: number;
  reach?: ArrayLike<number>;
  shift?: ArrayLike<number>;
}

/** A corridor profile (one value every `REACH_STEP_M`) read `s` metres down. */
function profileAt(profile: ArrayLike<number>, s: number): number {
  const f = s / REACH_STEP_M;
  const i = Math.min(profile.length - 1, Math.floor(f));
  const j = Math.min(profile.length - 1, i + 1);
  return profile[i]! + (profile[j]! - profile[i]!) * (f - i);
}

/** The corridor funnels to the run-in's width over the last metres of piste. */
const funnel = (route: Pick<RouteTrack, 'rideEnd'>, s: number): number =>
  smoothstep01((route.rideEnd - s) / 30, 0, 1);

/** Sideways room `s` metres down a route (m): the piste corridor, then a
 *  narrow run-in, then nothing at all into the portal. */
export function routeReach(route: RouteTrack, s: number): number {
  if (s >= route.rideEnd) {
    return RUN_IN_REACH_M * smoothstep01((route.track.length - s - 12) / 10, 0, 1);
  }
  const room = route.reach?.length ? profileAt(route.reach, s) : route.weaveM;
  return RUN_IN_REACH_M + (room - RUN_IN_REACH_M) * funnel(route, s);
}

/** Middle of the corridor off the track `s` metres down a route (m). */
export function routeShift(route: RouteTrack, s: number): number {
  if (!route.shift?.length || s >= route.rideEnd) return 0;
  return profileAt(route.shift, s) * funnel(route, s);
}

export class LiftTraffic {
  readonly layout: CompiledLayout;
  private readonly crew: Rider[] = [];
  readonly riders: readonly TrafficRider[] = this.crew;
  private readonly rng: Rng;
  private readonly order: Rider[] = [];
  private readonly boarded: BoardedRider[] = [];
  private readonly sample: TrackSample = { x: 0, z: 0, tx: 0, tz: 1 };
  /** Scratch for leftOfTravel (see crowdMotion). */
  private readonly left = { x: 0, z: 0 };
  private readonly totalWeight: number;
  /** Wait spot (the maze's end) and its distance to the loading point. */
  private readonly wait: XZ;
  private readonly loadDist: number;

  constructor(layout: TrafficLayout, seed: number) {
    this.layout = compileTrafficLayout(layout);
    this.rng = new Rng(seed);
    this.totalWeight = layout.routes.reduce((sum, r) => sum + r.weight, 0);
    const mazeLen = this.layout.maze.length;
    const end = this.layout.maze.sample(mazeLen, this.sample);
    this.wait = { x: end.x, z: end.z };
    this.loadDist = Math.hypot(layout.load.x - end.x, layout.load.z - end.z);
    const queued = Math.min(
      Math.round(layout.population * QUEUE_START_SHARE),
      QUEUE_AT_START,
      Math.floor((mazeLen - 1) / QUEUE_GAP_M),
    );
    // Most of the rest are already somewhere on the mountain.
    const riding = Math.round((layout.population - queued) * RIDING_START_SHARE);
    const starters: number[] = [];
    for (let id = 0; id < layout.population; id++) {
      const rider: Rider = {
        id,
        phase: 'away',
        route: 0,
        toGo: 0,
        speed: 0,
        cruise: 10,
        weaveLenM: 40,
        weavePhase: 0,
        weaveAmp: 1,
        side: 0,
        partner: -1,
        buddy: -1,
        timer: 0,
        skill: 1,
        dodge: 0,
        dodgeRate: 0,
        calm: 0,
        fallT: -1,
        fallToe: false,
        fallSit: false,
        fallLie: 1.5,
        airT: -1,
        airDur: 0.7,
        airHeight: 0.6,
        airTurns: 0,
        grab: false,
        x: 0,
        z: 0,
        dirX: 0,
        dirZ: 1,
        mode: 'wait',
        carve: 0,
        brake: 0,
        push: 0,
        airY: 0,
        spin: 0,
        react: -1,
        forcedRoute: -1,
        decided: false,
        passing: 0,
      };
      this.crew.push(rider);
      if (id < queued) {
        rider.phase = 'maze';
        rider.toGo = id * QUEUE_GAP_M;
      } else if (id < queued + riding) {
        this.dropIn(rider, this.pickRoute());
        const route = this.layout.routes[rider.route]!;
        // The first few of every piste are just setting off from its top (the
        // player starts up there: the mountain must not look empty from it);
        // the rest are somewhere between there and the skate run.
        const started = (starters[rider.route] = (starters[rider.route] ?? 0) + 1);
        const toEntry =
          started <= TOP_STARTERS
            ? route.track.length -
              (STARTER_FIRST_M + (started - 1) * STARTER_GAP_M + this.rng.next() * 15)
            : SKATE_RUN_M + this.rng.next() * (route.track.length - SKATE_RUN_M) * 0.95;
        rider.toGo = mazeLen + toEntry;
        rider.speed = this.zoneSpeed(rider, toEntry);
      } else {
        rider.timer = this.rng.range(0, 14);
      }
    }
    for (const rider of this.crew) this.place(rider);
  }

  /** Riders standing in the maze right now, front first — pinepeakWorld poses
   *  them for the plaza colliders from this, and the tests read the line. */
  queue(): TrafficRider[] {
    return this.riders.filter((r) => r.phase === 'maze').sort(byToGo);
  }

  /**
   * Puts a resting rider on `route`, `s` metres down its track (someone who
   * just rode away from the top station). Null when everyone is out already.
   */
  adopt(route: number, s: number): TrafficRider | null {
    const r = this.crew.find((o) => o.phase === 'away' && o.forcedRoute < 0);
    if (!r) return null;
    this.dropIn(r, route);
    r.toGo -= s;
    r.buddy = -1;
    this.place(r);
    return r;
  }

  /**
   * Advances every rider by `dt` seconds. Returns who sat down on the chair
   * that just crossed the loading point (valid until the next step).
   */
  step(dt: number, env: TrafficEnv): readonly BoardedRider[] {
    const { layout, crew: riders, order } = this;
    const mazeLen = layout.maze.length;
    this.boarded.length = 0;
    this.sortLine();

    if (env.chairAtLoad && (!env.hold || env.share)) {
      let stillLoading = false;
      for (const r of riders) {
        if (r.phase !== 'load') continue;
        // Sharing the player's chair: close enough is on (they hurry over) —
        // whoever stood ready, a pair included: nobody is left standing
        // where the player sits.
        if (env.share || r.toGo <= -this.loadDist + 0.15) {
          this.boarded.push({ id: r.id, side: r.side });
          this.recycle(r);
        } else stillLoading = true;
      }
      // The line that stood ready steps up behind the chair that just left.
      if (!stillLoading && !env.hold && this.rng.next() < layout.boardChance) {
        for (const r of order) {
          if (r.phase !== 'maze' || r.toGo > 0.1 || r.speed > 0) break;
          r.phase = 'load';
          r.react = -1;
        }
        // No re-sort here: the only reader of `order` before the rebuild below
        // (the invite, next) skips whenever anybody moved to the load line.
      }
    }

    if (env.invite && !riders.some((r) => r.phase === 'load')) {
      const front = order[0];
      if (front && front.phase === 'maze' && front.toGo <= 0.1 && front.speed === 0) {
        front.phase = 'load';
        front.react = -1;
      }
    }

    for (const r of riders) {
      if (r.phase !== 'away') continue;
      r.timer -= dt;
      if (r.timer <= 0) this.trySpawn(r, env);
    }
    // The one rebuild of the line per step: spawns and the step-ups above
    // changed who is on it; everything below reads `order`.
    this.sortLine();
    this.pairUp();

    for (let k = 0; k < order.length; k++) {
      const r = order[k]!;
      const toEntry = r.toGo - mazeLen;
      const stop = this.stopFor(k);
      let limit = r.phase === 'maze' ? MAZE_MS : this.zoneSpeed(r, toEntry);
      if (r.phase === 'approach') {
        limit = Math.min(limit, this.mind(r, dt, env.player));
        this.dare(r, dt, toEntry);
      }
      this.advance(r, dt, stop, limit, r.phase === 'approach' && toEntry > SKATE_RUN_M);
      if (r.phase === 'approach' && r.toGo <= mazeLen) r.phase = 'maze';
    }
    for (const r of riders) {
      if (r.phase === 'load') this.advance(r, dt, -this.loadDist, LOAD_MS, false);
      this.place(r);
    }
    return this.boarded;
  }

  /** Active riders short of the loading lane, nearest the gate first. */
  private sortLine(): void {
    const order = this.order;
    order.length = 0;
    for (const r of this.crew) if (r.phase === 'approach' || r.phase === 'maze') order.push(r);
    order.sort(byToGo);
  }

  /** The front rider picks whoever is right behind as a seat mate, or not. */
  private pairUp(): void {
    const leader = this.order[0];
    if (!leader || leader.decided || leader.toGo > PAIR_DECIDE_M) return;
    leader.decided = true;
    const next = this.order[1];
    if (!next || next.decided || next.toGo - leader.toGo > 8) return;
    const together = next.buddy === leader.id || leader.buddy === next.id;
    if (!together && this.rng.next() > 0.3) return;
    leader.side = this.rng.next() < 0.5 ? 1 : -1;
    next.side = leader.side === 1 ? -1 : 1;
    leader.partner = next.id;
    next.partner = leader.id;
    next.decided = true;
  }

  /** Where rider `k` of the line has to stop (a `toGo` value). */
  private stopFor(k: number): number {
    const order = this.order;
    const r = order[k]!;
    const mazeLen = this.layout.maze.length;
    const mergeAt = mazeLen + MERGE_ZONE_M;
    // Out on the piste there is room to pass; the run-in is single file.
    const route = this.layout.routes[r.route]!;
    const runIn = route.track.length - route.rideEnd;
    if (r.toGo > mazeLen + runIn) return 0;
    for (let j = k - 1; j >= 0; j--) {
      const ahead = order[j]!;
      // Different approaches only see each other once they merge.
      if (ahead.route !== r.route && r.toGo > mergeAt && ahead.toGo > mazeLen) continue;
      // A pair closes up side by side for the last couple of metres.
      if (r.partner === ahead.id && ahead.toGo < 2.5) return 0;
      return ahead.toGo + QUEUE_GAP_M + r.speed * 0.9;
    }
    return 0;
  }

  /** Speed the terrain allows `toEntry` metres before the maze (approach). */
  private zoneSpeed(r: Rider, toEntry: number): number {
    if (toEntry <= SKATE_RUN_M) return SKATE_MS;
    const decel = this.coastDecel(r);
    const coast = Math.sqrt(SKATE_MS * SKATE_MS + 2 * decel * (toEntry - SKATE_RUN_M));
    const glide = this.layout.routes[r.route]!.glideMs ?? 0;
    return Math.min(r.cruise, Math.max(coast, toEntry > SKATE_RUN_M + 12 ? glide : 0));
  }

  /** Deceleration that takes this rider from cruise to a skate on the run-in. */
  private coastDecel(r: Rider): number {
    const route = this.layout.routes[r.route]!;
    const flat = Math.max(8, route.track.length - route.rideEnd - SKATE_RUN_M);
    return Math.max(COAST_DECEL, (r.cruise * r.cruise - SKATE_MS * SKATE_MS) / (2 * flat));
  }

  /** Half-swing of this rider's turns at `s` (m). */
  private swingAt(r: Rider, route: RouteTrack, s: number): number {
    return (
      Math.min(route.weaveM * r.weaveAmp, routeReach(route, Math.min(s, route.rideEnd - 0.01))) *
      smoothstep01((route.rideEnd - s) / WEAVE_FADE_M, 0, 1) *
      (1 - r.calm)
    );
  }

  /**
   * The radar: with the player ahead and on (or near) this rider's line, the
   * rider drifts to pass with a berth — on the side they are already on, the
   * other one if the corridor has no room there — and brakes if there is no
   * way round. Returns the speed the rider allows themselves.
   */
  private mind(r: Rider, dt: number, player: TrafficPlayer | undefined): number {
    const route = this.layout.routes[r.route]!;
    const s = route.track.length - (r.toGo - this.layout.maze.length);
    let want = 0;
    let limit = Infinity;
    let engaged = false;
    let calm = 0;
    if (player && r.fallT < 0) {
      const p = route.track.sample(s, this.sample);
      const relX = player.x - p.x;
      const relZ = player.z - p.z;
      const along = relX * p.tx + relZ * p.tz;
      const left = leftOfTravel(p.tx, p.tz, this.left);
      const side = relX * left.x + relZ * left.z - routeShift(route, s);
      const ahead = RADAR_AHEAD_M + r.speed * RADAR_AHEAD_SEC;
      if (along > -RADAR_BEHIND_M && along < ahead && Math.abs(side) < RADAR_SIDE_M + BERTH_M) {
        const reach = routeReach(route, s);
        const swing = this.swingAt(r, route, s) * Math.sin(r.weavePhase);
        // Pass on the side already taken, the other one if there is no room
        // there — and stick to the choice: no dithering in front of them.
        let way = r.passing;
        if (way === 0) {
          way = swing + r.dodge >= side ? 1 : -1;
          if (Math.abs(side + way * BERTH_M) > reach && Math.abs(side - way * BERTH_M) <= reach)
            way = -way;
          r.passing = way;
        }
        const pass = Math.max(-reach, Math.min(reach, side + way * BERTH_M));
        engaged = true;
        // Ease in with distance: a far-off player bends the line only a little.
        // The turns stop too: a straight line past them, then back to carving.
        const urgency = Math.min(1, smoothstep01(1 - Math.max(0, along) / ahead, 0, 1) * 2.2);
        calm = urgency;
        want = pass * urgency;
        // No berth to be had (a narrow run-in): slow right down behind them.
        if (along > 0 && Math.abs(pass - side) < BERTH_M * 0.6)
          limit = Math.max(0, (along - 3) * 0.6);
      }
    }
    if (!engaged) r.passing = 0;
    r.calm += (calm - r.calm) * Math.min(1, dt * (calm > r.calm ? 3 : 1.2));
    const step = (want - r.dodge) * Math.min(1, dt * DODGE_RATE);
    const cap = DODGE_MAX_MS * dt;
    const moved = Math.max(-cap, Math.min(cap, step));
    r.dodge += moved;
    r.dodgeRate = dt > 0 ? moved / dt : 0;
    return limit;
  }

  /** Falls and tricks: what a rider's skill lets them try, and get wrong. */
  private dare(r: Rider, dt: number, toEntry: number): void {
    if (r.fallT >= 0 || r.airT >= 0 || r.speed < 3.5) return;
    const route = this.layout.routes[r.route]!;
    const s = route.track.length - toEntry;
    if (s > route.rideEnd - CALM_M) return;
    if (this.rng.next() < FALL_RATE[r.skill]! * dt) {
      this.fall(r);
      return;
    }
    if (r.speed < 7 || routeReach(route, s) < 3) return;
    if (this.rng.next() > TRICK_RATE[r.skill]! * dt) return;
    const big = r.skill === 2;
    r.airT = 0;
    r.airDur = big ? this.rng.range(0.7, 0.95) : this.rng.range(0.5, 0.7);
    r.airHeight = big ? this.rng.range(0.7, 1.15) : this.rng.range(0.35, 0.6);
    const spins = this.rng.next() < (big ? 0.6 : 0.4);
    r.airTurns = spins ? (this.rng.next() < 0.5 ? 1 : -1) : 0;
    r.grab = big ? this.rng.next() < 0.7 : !spins && this.rng.next() < 0.3;
  }

  private fall(r: Rider): void {
    r.fallT = 0;
    r.airT = -1;
    r.fallToe = this.rng.next() < 0.45;
    r.fallSit = !r.fallToe && r.speed < SIT_FALL_BELOW_MS;
    // Beginners take a moment before they try again.
    r.fallLie = r.skill === 0 ? this.rng.range(1.2, 3.2) : this.rng.range(0.4, 1.2);
  }

  private advance(r: Rider, dt: number, stop: number, limit: number, canGlide: boolean): void {
    const room = r.toGo - stop;
    if (r.fallT >= 0) {
      // Down: slides to a stop, gets up, drops back in.
      r.fallT += dt;
      r.speed = Math.max(0, r.speed - 7 * dt);
      r.toGo -= Math.min(r.speed * dt, Math.max(0, room));
      if (fallStage(r.fallT, r.fallLie).stage === 'done') r.fallT = -1;
      return;
    }
    if (r.airT >= 0) {
      // In the air nothing steers or brakes.
      r.airT += dt;
      r.toGo -= Math.min(r.speed * dt, Math.max(0, room));
      if (r.airT >= r.airDur) {
        r.airT = -1;
        const risk = TRICK_FAIL[r.skill]! * (r.airTurns !== 0 ? 1 : 0.35);
        if (this.rng.next() < risk) this.fall(r);
      }
      return;
    }
    let target = Math.min(limit, room > STOP_SLACK_M ? stopSpeed(room, STOP_DECEL) : 0);
    if (r.speed === 0) {
      // Stopped: wait for real room, then react a beat after whoever is ahead.
      if (room < START_GAP_M) {
        target = 0;
        r.react = -1;
      } else {
        if (r.react < 0) r.react = this.rng.range(0.15, 0.7);
        r.react = Math.max(0, r.react - dt);
        if (r.react > 0) target = 0;
      }
    }
    r.speed = easeToward(r.speed, target, TRAFFIC_GAIT, dt);
    if (target === 0 && r.speed < 0.05) r.speed = 0;
    if (r.speed === 0) {
      r.push = 0;
      return;
    }
    let move = r.speed * dt;
    if (!(canGlide && r.speed > GLIDE_MIN_MS)) {
      // Skating surges with every push and glides in between.
      r.push = pushCycle(r.push, PUSH_RATE + (PUSH_RATE_PER_MS * r.speed) / SKATE_MS, dt);
      move *= skateSurge(r.push);
    } else {
      r.weavePhase = (r.weavePhase + (TAU * move) / r.weaveLenM) % TAU;
    }
    r.toGo -= Math.min(move, Math.max(0, room));
  }

  /** Writes the pose (`x`, `z`, heading, mode…) for the rider's `toGo`. */
  private place(r: Rider): void {
    const { layout, sample } = this;
    r.carve = 0;
    r.brake = 0;
    r.airY = 0;
    r.spin = 0;
    if (r.phase === 'away') {
      r.mode = 'wait';
      return;
    }
    const mazeLen = layout.maze.length;
    const pair = r.side * PAIR_OFFSET_M;
    if (r.phase === 'load') {
      // Out of the pen and across into the lane, then square to the line.
      const u = clamp01(-r.toGo / this.loadDist);
      const fromX = this.wait.x + layout.loadAhead.x * pair;
      const fromZ = this.wait.z + layout.loadAhead.z * pair;
      const moveX = layout.load.x + layout.across.x * pair - fromX;
      const moveZ = layout.load.z + layout.across.z * pair - fromZ;
      r.x = fromX + moveX * u;
      r.z = fromZ + moveZ * u;
      const moveLen = Math.hypot(moveX, moveZ) || 1;
      const k = smoothstep01(u * 1.5 - 0.25, 0, 1);
      const dx = (moveX / moveLen) * (1 - k) + layout.loadAhead.x * k;
      const dz = (moveZ / moveLen) * (1 - k) + layout.loadAhead.z * k;
      const len = Math.hypot(dx, dz) || 1;
      r.dirX = dx / len;
      r.dirZ = dz / len;
      r.mode = r.speed > 0 ? 'skate' : 'wait';
      return;
    }
    if (r.phase === 'maze') {
      layout.maze.sample(mazeLen - r.toGo, sample);
      const gate = pair * smoothstep01((3 - r.toGo) / 2.5, 0, 1);
      r.x = sample.x + layout.loadAhead.x * gate;
      r.z = sample.z + layout.loadAhead.z * gate;
      r.dirX = sample.tx;
      r.dirZ = sample.tz;
      r.mode = r.speed > 0 ? 'skate' : 'wait';
      return;
    }
    const route = layout.routes[r.route]!;
    const toEntry = r.toGo - mazeLen;
    const s = route.track.length - toEntry;
    route.track.sample(s, sample);
    // Linked turns on the piste, fading out into the run-in; the dodge on top,
    // never past what the corridor allows.
    const amp = this.swingAt(r, route, s);
    const reach = routeReach(route, s);
    const free = amp * Math.sin(r.weavePhase) + r.dodge;
    const held = Math.max(-reach, Math.min(reach, free));
    const lat = held + routeShift(route, s);
    const slope =
      (held === free
        ? (amp * Math.cos(r.weavePhase) * TAU) / r.weaveLenM + r.dodgeRate / Math.max(r.speed, 2)
        : 0) +
      (routeShift(route, s + 2) - routeShift(route, s - 2)) / 4;
    // Left of travel in XZ (y up): (tz, −tx).
    const left = leftOfTravel(sample.tx, sample.tz, this.left);
    r.x = sample.x + left.x * lat;
    r.z = sample.z + left.z * lat;
    const dx = sample.tx + left.x * slope;
    const dz = sample.tz + left.z * slope;
    const len = Math.hypot(dx, dz);
    r.dirX = dx / len;
    r.dirZ = dz / len;
    if (r.fallT >= 0) {
      r.mode = 'fall';
      return;
    }
    if (r.airT >= 0) {
      const u = r.airT / r.airDur;
      r.mode = 'air';
      r.airY = 4 * r.airHeight * u * (1 - u);
      r.spin = r.airTurns * TAU * smoothstep01(u, 0, 1);
      return;
    }
    const gliding = toEntry > SKATE_RUN_M && r.speed > GLIDE_MIN_MS;
    r.mode = r.speed === 0 ? 'wait' : !gliding ? 'skate' : s < route.rideEnd ? 'ride' : 'coast';
    if (!gliding) return;
    const swing = route.weaveM > 0 ? amp / route.weaveM : 0;
    r.carve = Math.max(
      -1,
      Math.min(1, -Math.sin(r.weavePhase) * swing + (r.dodgeRate / DODGE_MAX_MS) * 0.8),
    );
    const slowing = this.zoneSpeed(r, toEntry) < r.cruise - 0.2;
    if (slowing) r.brake = clamp01((this.coastDecel(r) - 0.7) / 1.0) * clamp01((r.speed - 3) / 3);
    // A beginner never lets the board run: every turn is half a side-slip.
    if (r.skill === 0 && r.mode === 'ride') r.brake = Math.max(r.brake, 0.5);
  }

  private pickRoute(): number {
    let pick = this.rng.next() * this.totalWeight;
    for (let i = 0; i < this.layout.routes.length; i++) {
      pick -= this.layout.routes[i]!.weight;
      if (pick <= 0) return i;
    }
    return this.layout.routes.length - 1;
  }

  private pickSkill(route: number): Skill {
    const mix = this.layout.routes[route]!.mix ?? DEFAULT_MIX;
    let pick = this.rng.next() * (mix[0] + mix[1] + mix[2]);
    for (const skill of [0, 1, 2] as const) {
      pick -= mix[skill];
      if (pick <= 0) return skill;
    }
    return 1;
  }

  private recycle(r: Rider): void {
    this.settle(r);
    r.phase = 'away';
    r.timer = this.rng.range(2, 12);
    r.speed = 0;
    r.buddy = -1;
  }

  /** Clears everything a rider was in the middle of (a fall, a hop, a dodge,
   *  a place at the gate): the clean slate both ends of a trip start from. */
  private settle(r: Rider): void {
    r.side = 0;
    r.partner = -1;
    r.push = 0;
    r.fallT = -1;
    r.airT = -1;
    r.dodge = 0;
    r.dodgeRate = 0;
    r.calm = 0;
    r.decided = false;
    r.react = -1;
    r.passing = 0;
  }

  /** Puts `r` at the top of `route` at cruising speed. */
  private dropIn(r: Rider, route: number): void {
    const track = this.layout.routes[route]!.track;
    this.settle(r);
    r.phase = 'approach';
    r.route = route;
    r.toGo = this.layout.maze.length + track.length;
    r.skill = this.pickSkill(route);
    const kind = SKILL[r.skill];
    r.cruise = this.rng.range(kind.cruise[0], kind.cruise[1]);
    r.speed = r.cruise;
    r.weaveLenM = this.rng.range(kind.turn[0], kind.turn[1]);
    r.weavePhase = this.rng.next() * TAU;
    r.weaveAmp = this.rng.range(kind.swing[0], kind.swing[1]);
  }

  private trySpawn(r: Rider, env: TrafficEnv): void {
    const forced = r.forcedRoute;
    const route = forced >= 0 ? forced : this.pickRoute();
    const track = this.layout.routes[route]!.track;
    const mazeLen = this.layout.maze.length;
    // A buddy drops in right behind its friend; anyone else needs clear snow.
    const clear = forced >= 0 ? 7 : 28;
    const taken = (at: number, room: number): boolean =>
      this.crew.some(
        (o) =>
          o.phase === 'approach' &&
          o.route === route &&
          Math.abs(track.length - (o.toGo - mazeLen) - at) < room,
      );
    // Normally from the top. With someone watching the top, a rider nobody
    // saw set off turns up on an unwatched stretch further down instead.
    let at = 0;
    let ok = !taken(0, clear) && env.canSpawn(route, 0);
    for (let i = 0; !ok && forced < 0 && i < JOIN_TRIES; i++) {
      at = this.rng.range(60, this.layout.routes[route]!.rideEnd * 0.75);
      ok = !taken(at, 28) && env.canSpawn(route, at);
    }
    if (!ok) {
      r.timer = 0.8;
      return;
    }
    r.forcedRoute = -1;
    const friend = forced >= 0 ? this.crew.find((o) => o.buddy === r.id) : undefined;
    this.dropIn(r, route);
    r.toGo -= at;
    if (friend && friend.phase === 'approach') {
      // Same line, same rhythm, half a turn behind.
      r.buddy = friend.id;
      r.skill = friend.skill;
      r.cruise = friend.cruise;
      r.speed = r.cruise;
      r.weaveLenM = friend.weaveLenM;
      r.weaveAmp = friend.weaveAmp;
      r.weavePhase = (friend.weavePhase - 0.9 + TAU) % TAU;
      return;
    }
    r.buddy = -1;
    if (this.rng.next() > 0.35) return;
    const next = this.crew.find((o) => o.phase === 'away' && o.forcedRoute < 0);
    if (!next) return;
    r.buddy = next.id;
    next.forcedRoute = route;
    next.timer = 1.3;
  }
}

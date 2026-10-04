import * as THREE from 'three';
import { hash01 } from '../../../simulation/mountain/pinepeak/noise';
import { clamp01, smoothstep01 } from '../../../simulation/math';
import type { XZ } from '../../../simulation/mountain/pinepeak/pinepeakLayout';
import type { WorldFocus } from '../../Renderer';
import { BOARDS, boardUnderFeet } from './crowdBoards';
import { ChairLine, seatMatrix, type ChairAtLoad, type ChairFeed, type Seat } from './crowdChairs';
import { wrapAngle } from './crowdMotion';
import { JACKETS, type Figure, type Stage } from './crowdFigure';
import { CHAIR_READY_SHARE, CHAIR_WAIT_SHARE } from '../../objects/riderAnimation';
import { attention, regard } from './crowdIdle';
import type { TrackSample } from './crowdTrack';
import type { DepartEnv, LiftDepartures } from './pinepeakLiftDepartures';
import {
  fallStage,
  type LiftTraffic,
  type RiderMode,
  type TrafficEnv,
} from './pinepeakLiftTraffic';

/**
 * The crowd's riders, posed from what pinepeakLiftTraffic (pistes, queue,
 * boarding) and pinepeakLiftDepartures (getting off at the top) decide: where
 * each figure stands, how it leans, which clips it plays, where its board is.
 */

export interface Riders {
  /** One per lift: who sits on which chair (the passengers are drawn from it). */
  lines: readonly ChairLine[];
  update(dt: number, focus: WorldFocus): void;
  /** A trick was landed at (x, z): whoever waits in a queue may cheer. */
  cheer(x: number, z: number, size: number): void;
}

/** Everything a rider figure plays. */
const RIDER_LOOPS = [
  'ride',
  'carve_toe',
  'carve_heel',
  'brake',
  'skate',
  'queue_idle',
  'seated',
  'chair_sit',
  'chair_stand',
  'air',
  'grab',
  'fall',
  'fall_toe',
  'recover',
  'recover_toe',
  'fall_sit',
  'recover_sit',
] as const;
export const RIDER_CLIPS: readonly string[] = RIDER_LOOPS;

/** Standing → seated on the arriving chair (s). */
const SIT_SEC = 0.6;
/** Off the seat and up on the board at the top (s). */
const STAND_SEC = 0.8;
/** Riders drop in only out of sight: this far away, or behind the camera. */
const SPAWN_CLEAR_M = 170;
const SPAWN_BEHIND_M = 35;
/** Joining a piste part-way down needs more distance still (a figure
 *  appearing on open snow shows from further than one cresting the top). */
const JOIN_CLEAR_M = 320;
const JOIN_BEHIND_M = 70;
/** The player this close to a loading point has the gate to themselves (m). */
const GATE_HOLD_M = 3.4;
/** The chair crossing the loading point this late in the player's boarding
 *  hold is the one they sit on (LiftSystem times it to the end of the hold). */
const SHARE_FROM_PROGRESS = 0.8;
/** Seats of a pair riding with the player, in seat widths off the chair's
 *  middle (the two pans left of it: the player sits on the right). */
const SHARED_PAIR_SIDES = [-0.5, -1.5] as const;
/** Only this early in the boarding hold does the front of the line get
 *  invited over to ride along. */
const INVITE_TO_PROGRESS = 0.5;
/** Lean into a carved turn at full edge (rad). */
const CARVE_BANK = 0.34;
/** A strapped rider's head already looks down the board, this far left (rad). */
const STANCE_LOOK = 0.4;

const UP = new THREE.Vector3(0, 1, 0);
const AXIS_X = new THREE.Vector3(1, 0, 0);

/** What posing a rider takes, whoever drives them. The stunts are the piste
 *  traffic's; a rider leaving the top station has none. */
export interface RiderPose {
  x: number;
  z: number;
  dirX: number;
  dirZ: number;
  mode: RiderMode;
  speed: number;
  push: number;
  carve?: number;
  brake?: number;
  airY?: number;
  spin?: number;
  grab?: boolean;
  fallT?: number;
  fallToe?: boolean;
  fallSit?: boolean;
  fallLie?: number;
}

/** Which clips a rider plays for what they are doing (pure, so it can be
 *  tested): the loops to blend in and at what weight, one clip held at a
 *  normalised time instead of playing, and the blend rate for `animate`. */
export interface RiderAims {
  aims: readonly { clip: string; weight: number }[];
  /** Clip held at `scrubT` (0..1), or null when everything plays. */
  scrubClip: string | null;
  scrubT: number;
  blend: number;
}

/**
 * The clip plan for a rider's pose. `queueClip` is what their crowd plays
 * while waiting (an old export without `queue_idle` falls back to `ride`).
 */
export function riderAims(pose: RiderPose, carve: number, queueClip: string): RiderAims {
  switch (pose.mode) {
    case 'wait':
      return { aims: [{ clip: queueClip, weight: 1 }], scrubClip: null, scrubT: 0, blend: 9 };
    case 'skate':
      return {
        aims: [{ clip: 'skate', weight: 1 }],
        scrubClip: 'skate',
        scrubT: pose.push,
        blend: 9,
      };
    case 'fall': {
      // Down in the snow and up again: clip times follow the fall's own
      // clock. Which fall it is — pitched forward, sat down, slammed back —
      // was settled when the rider went down.
      const { stage: part, progress } = fallStage(pose.fallT ?? 0, pose.fallLie ?? 1);
      const clip = `${part === 'recover' ? 'recover' : 'fall'}${
        pose.fallToe ? '_toe' : pose.fallSit ? '_sit' : ''
      }`;
      return {
        aims: [{ clip, weight: 1 }],
        scrubClip: clip,
        scrubT: progress,
        blend: part === 'fall' ? 16 : 7,
      };
    }
    case 'air':
      return {
        aims: [{ clip: pose.grab ? 'grab' : 'air', weight: 1 }],
        scrubClip: null,
        scrubT: 0,
        blend: 11,
      };
    case 'ride':
    case 'coast': {
      // Regular stance: a left turn is on the heel edge, a right one on the toes.
      const edge = Math.abs(carve);
      const brake = (pose.brake ?? 0) * (1 - edge);
      // Coasting slow on the flat, the rider stands up out of the crouch.
      const tall = (1 - edge - brake) * smoothstep01((6.5 - pose.speed) / 3, 0, 1);
      return {
        aims: [
          { clip: 'ride', weight: Math.max(0, 1 - edge - brake - tall) },
          { clip: carve > 0 ? 'carve_heel' : 'carve_toe', weight: edge },
          { clip: 'brake', weight: brake },
          // (An old export without `queue_idle` stands tall in `ride` itself.)
          { clip: queueClip, weight: queueClip === 'ride' ? 1 - edge - brake : tall },
        ],
        scrubClip: null,
        scrubT: 0,
        blend: 7,
      };
    }
  }
}

/** The player's own ride, as the crowd sees it. */
export type PlayerLift = NonNullable<WorldFocus['lift']>;

/**
 * What a lane makes of the player boarding nearby (pure, so it can be
 * tested): do they take a rider from the loading line onto the chair about
 * to leave (`share`), and — having just started — does the front of the line
 * get invited over (`invite`)?
 */
export function playerShare(
  ride: PlayerLift | null,
  layoutLiftId: string,
  atLoad: ChairAtLoad | null,
): { share: boolean; invite: boolean } {
  const mine = ride !== null && ride.id === layoutLiftId ? ride : null;
  return {
    share:
      mine !== null &&
      atLoad !== null &&
      (mine.status === 'boarding'
        ? mine.progress > SHARE_FROM_PROGRESS
        : mine.chair === atLoad.chair),
    invite: mine?.status === 'boarding' && mine.progress < INVITE_TO_PROGRESS,
  };
}

/** A rider and the figure that shows them. */
interface RiderView {
  figure: Figure;
  slot: number;
  jacket: number;
  board: number;
  yaw: number;
  normal: THREE.Vector3;
  /** Was hidden last frame: the next pose snaps instead of easing in. */
  fresh: boolean;
  /** Just off a chair at the top: standing up out of the seat, from where
   *  it hung (world). */
  stand: { t: number; from: THREE.Vector3 } | null;
  /** Sitting down on a chair: the hand-off to the instanced passenger. */
  sit: {
    chair: number;
    side: number;
    t: number;
    from: THREE.Vector3;
    turn: THREE.Quaternion;
  } | null;
}

interface Lane {
  traffic: LiftTraffic;
  line: ChairLine;
  views: RiderView[];
  /** Top of each route: where riders drop in. */
  spawns: XZ[];
  /** The step env, built once; only its flags change per frame. */
  env: TrafficEnv;
}

interface Top {
  sim: LiftDepartures;
  views: RiderView[];
  /** The step env, built once. */
  env: DepartEnv;
}

export function buildRiders(
  stage: Stage,
  traffic: readonly LiftTraffic[],
  departures: readonly LiftDepartures[],
  chairs: (liftId: string) => ChairFeed | null,
  group: THREE.Group,
): Riders {
  const { rig, boards, sight, rng, groundY } = stage;
  const queueClip = rig.clip('queue_idle', 'ride');
  // (An old export without the chair one-shots sits and stands in `seated`.)
  const sitClip = rig.clip('chair_sit', 'seated');
  const standClip = rig.clip('chair_stand', 'seated');
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const q2 = new THREE.Quaternion();
  const v = new THREE.Vector3();
  const v2 = new THREE.Vector3();
  const sample: TrackSample = { x: 0, z: 0, tx: 0, tz: 1 };

  const makeView = (jacket: number, board: number): RiderView => {
    const slot = stage.slot();
    const figure = rig.figure(RIDER_LOOPS, jacket, slot);
    // The seated pose is the frozen one the chair passengers are drawn in.
    figure.scrub('seated', 0);
    figure.root.visible = false;
    group.add(figure.root);
    boards.colour(slot, board);
    return {
      figure,
      slot,
      jacket,
      board,
      yaw: 0,
      normal: new THREE.Vector3(0, 1, 0),
      fresh: true,
      stand: null,
      sit: null,
    };
  };

  const lanes: Lane[] = traffic.map((sim, i) => {
    const lane: Lane = {
      traffic: sim,
      line: new ChairLine(rng),
      views: sim.riders.map((rider) =>
        makeView(
          Math.floor(hash01(rider.id, i, 41) * JACKETS.length),
          Math.floor(hash01(rider.id, i, 101) * BOARDS.length),
        ),
      ),
      spawns: sim.layout.routes.map((route) => {
        const p = route.track.sample(0, { x: 0, z: 0, tx: 0, tz: 1 });
        return { x: p.x, z: p.z };
      }),
      // Stand-in, replaced at once below: canSpawn closes over its own lane.
      env: { chairAtLoad: false, hold: false, canSpawn: () => false },
    };
    // The spawn test reads the lane it belongs to: built once, per lane.
    lane.env.canSpawn = (route: number, s: number): boolean => {
      if (s === 0) {
        const top = lane.spawns[route]!;
        return sight.hidden(top.x, top.z, SPAWN_CLEAR_M, SPAWN_BEHIND_M);
      }
      // Joining part-way down: only where it cannot be seen happening.
      const p = lane.traffic.layout.routes[route]!.track.sample(s, sample);
      return sight.hidden(p.x, p.z, JOIN_CLEAR_M, JOIN_BEHIND_M);
    };
    return lane;
  });
  // Whoever is already at a top when the session starts has a look too.
  const tops: Top[] = departures.map((sim) => ({
    sim,
    views: sim.riders.map((rider) =>
      makeView(rider.tag % JACKETS.length, rider.tag % BOARDS.length),
    ),
    env: {
      unseen: (x: number, z: number) => sight.hidden(x, z, SPAWN_CLEAR_M, SPAWN_BEHIND_M),
    },
  }));

  /** Board under the boots of a strapped rider, in the figure's frame:
   *  measured once on a riding pose — every rider is the same model. */
  const underFeet = new THREE.Matrix4();
  {
    const first = (lanes[0] ?? tops[0])?.views[0]?.figure;
    if (first) {
      first.snapTo('ride');
      first.scrub('ride', 0);
      first.see(0);
      first.animate(0, 0, 1, 0);
      first.pace('ride', 1);
      underFeet.copy(boardUnderFeet(first.root, first.body));
      first.root.visible = false;
    }
  }

  function hide(view: RiderView): void {
    if (view.figure.root.visible) {
      view.figure.root.visible = false;
      boards.hide(view.slot);
    }
    view.fresh = true;
    view.stand = null;
  }

  /** Gives a view the look of the rider it takes over. */
  function dress(view: RiderView, jacket: number, board: number): void {
    view.jacket = jacket;
    view.board = board;
    rig.dress(view.figure, jacket);
    boards.colour(view.slot, board);
  }

  /** A passenger reached the top: off the chair, a figure again. */
  function getOff(lane: Lane, seat: Seat, chairYaw: number, from: THREE.Vector3): void {
    const top = tops.find((t) => t.sim.layout.liftId === lane.traffic.layout.liftId);
    const rider = top?.sim.release(seat.jacket, seat.side);
    if (!top || !rider) return;
    const view = top.views[rider.id]!;
    dress(view, seat.jacket, seat.board);
    // Stands up out of the seat, still facing the way the chair travels
    // (sim yaw 0 faces −Z; the figure's chest is its +Z, a quarter turn from
    // the board on its +X): the turn onto the board comes with the stand-up.
    view.figure.snapTo(standClip);
    view.figure.scrub(standClip, standClip === 'chair_stand' ? CHAIR_READY_SHARE : 0);
    view.yaw = Math.atan2(Math.cos(chairYaw), Math.sin(chairYaw)) + Math.PI / 2;
    view.stand = { t: 0, from };
    view.normal.set(0, 1, 0);
    view.fresh = false;
    view.figure.root.visible = true;
  }

  function updateTop(top: Top, dt: number, focus: WorldFocus): void {
    const done = top.sim.step(dt, top.env);
    for (const rider of done) {
      // The way down ends on a piste: its traffic takes the rider from here.
      const join = top.sim.layout.ways[rider.way]!.join;
      const lane = join && lanes.find((l) => l.traffic.layout.liftId === join.liftId);
      const route = lane?.traffic.layout.routes.findIndex((r) => r.pisteId === join!.pisteId) ?? -1;
      const taken = lane && route >= 0 ? lane.traffic.adopt(route, join!.s) : null;
      if (!lane || !taken) continue;
      const from = top.views[rider.id]!;
      const to = lane.views[taken.id]!;
      dress(to, from.jacket, from.board);
      to.yaw = from.yaw;
      to.normal.copy(from.normal);
      to.fresh = false;
      to.figure.snapTo('ride');
      top.sim.retire(rider);
    }
    top.sim.riders.forEach((rider, i) => {
      const view = top.views[i]!;
      if (rider.phase === 'idle' || !view.figure.see(sight.dist(rider.x, rider.z))) hide(view);
      else poseRider(rider, view, dt, focus);
    });
  }

  function updateLane(lane: Lane, dt: number, focus: WorldFocus): void {
    const { traffic, line } = lane;
    const layout = traffic.layout;
    const player = focus.position;
    const atLoad = line.sync(chairs(layout.liftId), dt);
    for (const { seat, yaw, at } of line.arrived()) getOff(lane, seat, yaw, at);
    // The player takes one end of their chair; whoever stood ready on the
    // loading line takes the other. Everyone else waits for the next one.
    const ride = focus.lift?.id === layout.liftId ? focus.lift : null;
    const decide = playerShare(ride, layout.liftId, atLoad);
    const share = decide.share;
    const env = lane.env;
    env.chairAtLoad = atLoad !== null;
    env.hold =
      ride?.status === 'boarding' ||
      Math.hypot(player.x - layout.load.x, player.z - layout.load.z) < GATE_HOLD_M;
    env.share = share;
    env.invite = decide.invite;
    env.player = player;
    const boarded = traffic.step(dt, env);
    const chair = atLoad?.chair ?? null;
    if (
      chair !== null &&
      boarded.length === 0 &&
      sight.hidden(layout.load.x, layout.load.z, SPAWN_CLEAR_M, SPAWN_BEHIND_M)
    )
      line.boardUnseen(chair);
    boarded.forEach((b, nth) => {
      const view = lane.views[b.id]!;
      const seen = view.figure.root.visible;
      hide(view);
      if (chair === null) return;
      // A single rider takes either end of the chair; with the player on it
      // (who has the right end) the left one — a pair, the two left pans.
      const side = share
        ? boarded.length > 1
          ? SHARED_PAIR_SIDES[nth % 2]!
          : -1
        : b.side !== 0
          ? b.side
          : rng.next() < 0.5
            ? 1
            : -1;
      if (!seen) {
        line.board(chair, { side, jacket: view.jacket, board: view.board });
        return;
      }
      view.figure.root.visible = true;
      view.sit = {
        chair,
        side,
        t: 0,
        from: view.figure.root.position.clone(),
        turn: view.figure.root.quaternion.clone(),
      };
    });

    traffic.riders.forEach((rider, i) => {
      const view = lane.views[i]!;
      if (view.sit) sitDown(lane, view, dt);
      else if (rider.phase === 'away' || !view.figure.see(sight.dist(rider.x, rider.z))) hide(view);
      else poseRider(rider, view, dt, focus);
    });
  }

  /** Which clips a rider plays for what they are doing; returns the blend rate. */
  function aimClips(figure: Figure, pose: RiderPose, carve: number): number {
    figure.rest();
    const plan = riderAims(pose, carve, queueClip);
    for (const { clip, weight } of plan.aims) figure.aim(clip, weight);
    if (plan.scrubClip !== null) figure.scrub(plan.scrubClip, plan.scrubT);
    return plan.blend;
  }

  /** Places a rider on the snow and picks the clips for what they are doing. */
  function poseRider(pose: RiderPose, view: RiderView, dt: number, focus: WorldFocus): void {
    const figure = view.figure;
    const y = groundY(pose.x, pose.z);
    // Person frame: the model faces +Z, the board (and the travel) lie on +X.
    const heading = Math.atan2(-pose.dirZ, pose.dirX);
    const e = 0.7;
    v.set(
      groundY(pose.x - e, pose.z) - groundY(pose.x + e, pose.z),
      2 * e,
      groundY(pose.x, pose.z - e) - groundY(pose.x, pose.z + e),
    ).normalize();
    const gliding = pose.mode === 'ride' || pose.mode === 'coast';
    if (view.fresh) {
      view.yaw = heading;
      view.normal.copy(v);
      figure.snapTo(pose.mode === 'wait' ? queueClip : pose.mode === 'skate' ? 'skate' : 'ride');
      view.fresh = false;
    } else {
      // The queue turns its corners; nobody spins on the spot.
      const turn = wrapAngle(heading - view.yaw);
      const rate = gliding || pose.mode === 'air' ? 9 : 4.5;
      view.yaw += Math.sign(turn) * Math.min(Math.abs(turn), rate * dt);
      view.normal.lerp(v, Math.min(1, dt * 8)).normalize();
    }
    const carve = gliding ? (pose.carve ?? 0) * clamp01(pose.speed / 6) : 0;
    figure.root.position.set(pose.x, y + 0.05 + (pose.airY ?? 0), pose.z);
    figure.root.quaternion
      .setFromUnitVectors(UP, view.normal)
      .multiply(q.setFromAxisAngle(UP, view.yaw + (pose.spin ?? 0)))
      // Leaning into the turn: toe side is the model's +Z (right of travel).
      .multiply(q2.setFromAxisAngle(AXIS_X, -carve * CARVE_BANK));

    let blend = aimClips(figure, pose, carve);
    if (view.stand) {
      // Up off the seat: the one-shot over whatever the legs do next, the
      // drop from the chair's height easing out under it.
      const stand = view.stand;
      stand.t += dt;
      const k = stand.t / STAND_SEC;
      if (k >= 1) view.stand = null;
      else {
        figure.rest();
        figure.aim(standClip, 1);
        if (standClip === 'chair_stand')
          figure.scrub(standClip, CHAIR_READY_SHARE + (1 - CHAIR_READY_SHARE) * k);
        // Off the seat itself: out of the chair and down onto the snow.
        figure.root.position.lerpVectors(stand.from, figure.root.position, smoothstep01(k, 0, 0.6));
        blend = 12;
      }
    }
    const { x: px, z: pz } = focus.position;
    const look =
      pose.mode === 'wait'
        ? regard(pose.x, pose.z, view.yaw, px, pz) - STANCE_LOOK * attention(pose.x, pose.z, px, pz)
        : 0;
    figure.animate(dt, stage.frame, blend, look);
    figure.root.updateMatrix();
    boards.place(view.slot, m.multiplyMatrices(figure.root.matrix, underFeet));
  }

  /** The rider at the loading line sits back onto the chair that scoops it. */
  function sitDown(lane: Lane, view: RiderView, dt: number): void {
    const sit = view.sit!;
    const figure = view.figure;
    const feed = lane.line.live();
    sit.t += dt;
    if (!feed || sit.t >= SIT_SEC) {
      // Handed over: from here up it is one more instanced passenger.
      lane.line.board(sit.chair, { side: sit.side, jacket: view.jacket, board: view.board });
      view.sit = null;
      hide(view);
      return;
    }
    seatMatrix(feed, sit.chair, sit.side, m).decompose(v, q, v2);
    const k = smoothstep01(sit.t / (SIT_SEC * 0.6), 0, 1);
    figure.root.position.lerpVectors(sit.from, v, k);
    figure.root.quaternion.copy(sit.turn).slerp(q, k);
    figure.rest();
    figure.aim(sitClip, 1);
    if (sitClip === 'chair_sit')
      figure.scrub(sitClip, CHAIR_WAIT_SHARE + (1 - CHAIR_WAIT_SHARE) * (sit.t / SIT_SEC));
    figure.see(sight.dist(figure.root.position.x, figure.root.position.z));
    figure.animate(dt, stage.frame, 16, 0);
  }

  return {
    lines: lanes.map((lane) => lane.line),
    update(dt, focus) {
      for (const lane of lanes) updateLane(lane, dt, focus);
      for (const top of tops) updateTop(top, dt, focus);
    },
    cheer(x, z, size) {
      for (const lane of lanes) {
        lane.traffic.riders.forEach((rider, i) => {
          if (rider.mode === 'wait' && rider.phase !== 'away')
            lane.views[i]!.figure.applaud(size, Math.hypot(rider.x - x, rider.z - z), rng);
        });
      }
    },
  };
}

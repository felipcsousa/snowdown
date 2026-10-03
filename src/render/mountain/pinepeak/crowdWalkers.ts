import * as THREE from 'three';
import { hash01 } from '../../../simulation/mountain/pinepeak/noise';
import { smoothstep01 } from '../../../simulation/math';
import type { WorldFocus } from '../../Renderer';
import { BOARDS, BOARD_SCALE } from './crowdBoards';
import { ANIMATE_RADIUS_M, JACKETS, type Figure, type Stage } from './crowdFigure';
import { IDLE_CLIPS, idlesOf, inSight, nextIdle, regard, type IdleClip } from './crowdIdle';
import { stopSpeed, wrapAngle } from './crowdMotion';
import type { StaffRig } from './crowdStaff';
import { CrowdTrack, type TrackSample } from './crowdTrack';
import type { Stander, Stroller } from './pinepeakNodes';
import { PROP_SCALE } from './pinepeakScale';

/**
 * The crowd on foot: people standing around the nodes with their board
 * planted in the snow beside them, and strollers carrying theirs between stops.
 */

export interface Walkers {
  update(dt: number, focus: WorldFocus): void;
  /** A trick was landed at (x, z): whoever stands near may cheer. */
  cheer(x: number, z: number, size: number): void;
  /** The staff's own models arrived: whoever is staff changes into theirs. */
  setStaff(staff: StaffRig): void;
}

/** Clips the figures of each kind play. */
const STROLLER_LOOPS = ['walk_carry', 'stand_carry', 'stand'] as const;
export const WALKER_CLIPS: readonly string[] = [...IDLE_CLIPS, ...STROLLER_LOOPS];

/** How long a stroller stands at each stop (s). */
const STROLL_DWELL_S: readonly [number, number] = [3.5, 8];
/** The stroll's own ease (this module's tuning, gentler than the queues'):
 *  drawing to a halt by the room left (m/s²), the creep it is raised by
 *  (m/s, so arriving still reads as motion) and how quickly the speed
 *  follows (1/s). */
const STROLL_STOP_DECEL = 0.9;
const STROLL_CREEP_MS = 0.12;
const STROLL_EASE = 4;
/** Authored stride of `walk_carry` at 1× (m/s, at the crowd's scale). */
const WALK_CLIP_SPEED_MS = 1.2 * PROP_SCALE;
/** Someone waves when the player walks up this close, this slowly… */
const WAVE_RADIUS_M = 6.5;
const WAVE_MAX_SPEED_MS = 6;
/** …at most one greeting every few seconds, and not the same person twice. */
const WAVE_EVERY_SEC = 5;
const WAVE_AGAIN_SEC = 30;

const UP = new THREE.Vector3(0, 1, 0);
/** Board held at the side by its top edge, in the figure's frame: deck plane
 *  vertical, nose a little raised along the way they walk. */
const CARRY_TURN = new THREE.Quaternion()
  .setFromAxisAngle(new THREE.Vector3(1, 0, 0), -0.35)
  .multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), Math.PI / 2))
  .multiply(new THREE.Quaternion().setFromAxisAngle(UP, -Math.PI / 2));

/** The moving parts of a stroller's walk (what `strollStep` advances). */
export interface StrollState {
  s: number;
  heading: 1 | -1;
  speed: number;
  /** Seconds left standing at the current stop. */
  dwell: number;
}

/**
 * One step of a stroller's walk along the stop distances (pure, tested):
 * eases toward the next stop, draws to a halt there, stands `roll`-drawn
 * seconds (a uniform in [0, 1)), then turns round at the ends of the line.
 * Mutates `walk` and returns the speed the step aimed for — the callers feed
 * it their own randoms.
 */
export function strollStep(
  walk: StrollState,
  stops: readonly number[],
  trackLength: number,
  cruise: number,
  dt: number,
  roll: number,
): number {
  let target = 0;
  if (walk.dwell > 0) walk.dwell -= dt;
  else {
    const ahead =
      walk.heading > 0
        ? (stops.find((s) => s > walk.s + 1e-3) ?? trackLength)
        : stops.reduce((best, s) => (s < walk.s - 1e-3 ? s : best), 0);
    const room = Math.abs(ahead - walk.s);
    target = Math.min(cruise, stopSpeed(room, STROLL_STOP_DECEL) + STROLL_CREEP_MS);
    const move = Math.min(walk.speed * dt, room);
    walk.s += walk.heading * move;
    if (room - move < 0.02) {
      walk.s = ahead;
      walk.dwell = STROLL_DWELL_S[0] + roll * (STROLL_DWELL_S[1] - STROLL_DWELL_S[0]);
      if (ahead >= trackLength - 1e-3) walk.heading = -1;
      else if (ahead <= 1e-3) walk.heading = 1;
      target = 0;
    }
  }
  walk.speed += (target - walk.speed) * Math.min(1, dt * STROLL_EASE);
  return target;
}

interface StanderView {
  figure: Figure;
  slot: number;
  spec: Stander;
  idle: IdleClip;
  /** Seconds left of the current idle. */
  left: number;
  /** Where their planted board stands in the snow (re-shown with the figure). */
  board: THREE.Matrix4;
  /** Was visible last time `see` ran: the board follows the flips. */
  shown: boolean;
}

interface StrollerView {
  figure: Figure;
  slot: number;
  track: CrowdTrack;
  /** Distances of the stops along the track. */
  stops: number[];
  s: number;
  heading: 1 | -1;
  speed: number;
  cruise: number;
  dwell: number;
  yaw: number;
  /** Was visible last frame: the carried board follows the flips. */
  shown: boolean;
}

export function buildWalkers(
  stage: Stage,
  standerSpecs: readonly Stander[],
  strollerSpecs: readonly Stroller[],
  group: THREE.Group,
): Walkers {
  const { rig, boards, sight, rng, groundY } = stage;
  const strollIdle = rig.clip('stand_carry', 'stand');
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const v = new THREE.Vector3();
  const v2 = new THREE.Vector3();
  const sample: TrackSample = { x: 0, z: 0, tx: 0, tz: 1 };
  /** Seconds since anyone waved: one greeting at a time. */
  let sinceWave = WAVE_EVERY_SEC;

  const standers: StanderView[] = standerSpecs.map((spec, i) => {
    const h = hash01(Math.round(spec.x * 10), Math.round(spec.z * 10), 97);
    const slot = stage.slot();
    const figure = rig.figure(
      idlesOf(spec.role),
      spec.jacket ?? Math.floor(h * JACKETS.length),
      slot,
    );
    group.add(figure.root);
    const y = groundY(spec.x, spec.z);
    figure.root.position.set(spec.x, y, spec.z);
    figure.root.rotation.y = spec.yaw;
    const first = nextIdle(spec.role, null, hash01(i, 11, 97), hash01(i, 13, 97));
    figure.snapTo(first.clip);
    // Board planted upright in the snow beside them (kept, so it can be
    // re-shown every time the figure comes back into sight).
    const side = h > 0.5 ? 1 : -1;
    const off = v
      .set(side * 0.55, 0.72, -0.15)
      .multiplyScalar(PROP_SCALE)
      .applyEuler(figure.root.rotation);
    q.setFromEuler(new THREE.Euler(0, spec.yaw + 0.3 * side, Math.PI / 2 - 0.12 * side, 'YXZ'));
    const board = new THREE.Matrix4().compose(v2.set(spec.x, y, spec.z).add(off), q, BOARD_SCALE);
    boards.place(slot, board);
    boards.colour(slot, Math.floor(hash01(i, 7, 101) * BOARDS.length));
    return {
      figure,
      slot,
      spec,
      idle: first.clip,
      left: first.holdSec * hash01(i, 17, 97),
      board,
      shown: true,
    };
  });

  const strollers: StrollerView[] = strollerSpecs.map((spec, i) => {
    const slot = stage.slot();
    const figure = rig.figure(STROLLER_LOOPS, Math.floor(hash01(i, 19, 41) * JACKETS.length), slot);
    group.add(figure.root);
    const track = new CrowdTrack(spec.stops);
    const stops: number[] = [0];
    for (let k = 1; k < spec.stops.length; k++) {
      const a = spec.stops[k - 1]!;
      const b = spec.stops[k]!;
      stops.push(stops[k - 1]! + Math.hypot(b.x - a.x, b.z - a.z));
    }
    boards.colour(slot, Math.floor(hash01(i, 23, 101) * BOARDS.length));
    figure.snapTo('walk_carry');
    const p = track.sample(spec.phase * track.length, sample);
    return {
      figure,
      slot,
      track,
      stops,
      s: spec.phase * track.length,
      heading: 1,
      speed: spec.speed,
      cruise: spec.speed,
      dwell: 0,
      yaw: Math.atan2(p.tx, p.tz),
      shown: true,
    };
  });

  function updateStander(view: StanderView, dt: number, focus: WorldFocus): void {
    const { figure, spec } = view;
    const dist = sight.dist(spec.x, spec.z);
    const shown = figure.see(dist);
    // The planted board follows the figure in and out of sight.
    if (shown !== view.shown) {
      view.shown = shown;
      if (shown) boards.place(view.slot, view.board);
      else boards.hide(view.slot);
    }
    if (!shown || dist > ANIMATE_RADIUS_M) return;
    view.left -= dt;
    if (view.left <= 0) {
      const next = nextIdle(spec.role, view.idle, rng.next(), rng.next());
      view.idle = next.clip;
      view.left = next.holdSec;
    }
    // A wave or a cheer is layered over a plain stance: over a hand already
    // on a hip or at the goggles it would bend the arm twice.
    const gesturing = figure.gesturing;
    figure.rest();
    figure.aim(gesturing ? 'stand' : view.idle, 1);
    const { x: px, z: pz } = focus.position;
    if (
      sinceWave > WAVE_EVERY_SEC &&
      figure.quiet > WAVE_AGAIN_SEC &&
      focus.speedMs < WAVE_MAX_SPEED_MS &&
      Math.hypot(px - spec.x, pz - spec.z) < WAVE_RADIUS_M &&
      inSight(spec.x, spec.z, spec.yaw, px, pz)
    ) {
      figure.gesture('wave', 0.35);
      sinceWave = 0;
    }
    figure.animate(dt, stage.frame, gesturing ? 7 : 2.2, regard(spec.x, spec.z, spec.yaw, px, pz));
  }

  /** Moves a stroller toward their next stop; they pause at each. */
  function stroll(view: StrollerView, dt: number): void {
    strollStep(view, view.stops, view.track.length, view.cruise, dt, rng.next());
  }

  function updateStroller(view: StrollerView, dt: number): void {
    const { figure, track } = view;
    // They keep walking (and carrying) whenever they can be seen: only the
    // mixer itself stops past the animation radius, as the riders' posing does.
    stroll(view, dt);
    const p = track.sample(view.s, sample);
    if (!figure.see(sight.dist(p.x, p.z))) {
      if (view.shown) {
        view.shown = false;
        boards.hide(view.slot);
      }
      return;
    }
    view.shown = true;
    const facing = Math.atan2(p.tx * view.heading, p.tz * view.heading);
    const turn = wrapAngle(facing - view.yaw);
    view.yaw += Math.sign(turn) * Math.min(Math.abs(turn), 2.6 * dt);
    figure.root.position.set(p.x, groundY(p.x, p.z), p.z);
    figure.root.rotation.y = view.yaw;
    const walking = smoothstep01((view.speed - 0.05) / 0.45, 0, 1);
    figure.rest();
    figure.aim('walk_carry', walking);
    figure.aim(strollIdle, 1 - walking);
    figure.pace('walk_carry', view.speed / WALK_CLIP_SPEED_MS);
    figure.animate(dt, stage.frame, 5, 0);
    // The board hangs from the right glove.
    if (!figure.hand) return;
    figure.root.updateMatrix();
    figure.root.updateMatrixWorld(true);
    figure.root.worldToLocal(figure.hand.getWorldPosition(v));
    v.x -= 0.04 * PROP_SCALE;
    v.y -= 0.15 * PROP_SCALE;
    boards.place(view.slot, m.compose(v, CARRY_TURN, BOARD_SCALE).premultiply(figure.root.matrix));
  }

  return {
    update(dt, focus) {
      sinceWave += dt;
      for (const view of standers) updateStander(view, dt, focus);
      for (const view of strollers) updateStroller(view, dt);
    },
    cheer(x, z, size) {
      for (const { figure, spec } of standers)
        figure.applaud(size, Math.hypot(spec.x - x, spec.z - z), rng);
    },
    setStaff(staff) {
      for (const view of standers) {
        const look = view.spec.staff;
        if (!look || !staff.has(look)) continue;
        const next = staff.figure(idlesOf(view.spec.role), look, view.slot);
        next.root.position.copy(view.figure.root.position);
        next.root.quaternion.copy(view.figure.root.quaternion);
        next.snapTo(view.idle);
        view.figure.root.removeFromParent();
        view.figure.dispose();
        group.add(next.root);
        view.figure = next;
      }
    },
  };
}

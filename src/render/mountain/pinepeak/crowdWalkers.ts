import * as THREE from 'three';
import { hash01 } from '../../../simulation/mountain/pinepeak/noise';
import type { WorldFocus } from '../../Renderer';
import { BOARDS, BOARD_SCALE } from './crowdBoards';
import { ANIMATE_RADIUS_M, JACKETS, type Figure, type Stage } from './crowdFigure';
import { IDLE_CLIPS, idlesOf, inSight, nextIdle, regard, type IdleClip } from './crowdIdle';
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

const smooth01 = (v: number): number => {
  const t = v < 0 ? 0 : v > 1 ? 1 : v;
  return t * t * (3 - 2 * t);
};
const wrapAngle = (a: number): number => Math.atan2(Math.sin(a), Math.cos(a));

interface StanderView {
  figure: Figure;
  slot: number;
  spec: Stander;
  idle: IdleClip;
  /** Seconds left of the current idle. */
  left: number;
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
    // Board planted upright in the snow beside them.
    const side = h > 0.5 ? 1 : -1;
    const off = v
      .set(side * 0.55, 0.72, -0.15)
      .multiplyScalar(PROP_SCALE)
      .applyEuler(figure.root.rotation);
    q.setFromEuler(new THREE.Euler(0, spec.yaw + 0.3 * side, Math.PI / 2 - 0.12 * side, 'YXZ'));
    boards.place(slot, m.compose(v2.set(spec.x, y, spec.z).add(off), q, BOARD_SCALE));
    boards.colour(slot, Math.floor(hash01(i, 7, 101) * BOARDS.length));
    return { figure, slot, spec, idle: first.clip, left: first.holdSec * hash01(i, 17, 97) };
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
    };
  });

  function updateStander(view: StanderView, dt: number, focus: WorldFocus): void {
    const { figure, spec } = view;
    const dist = sight.dist(spec.x, spec.z);
    figure.see(dist);
    if (dist > ANIMATE_RADIUS_M) return;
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
    let target = 0;
    if (view.dwell > 0) view.dwell -= dt;
    else {
      const { track } = view;
      const ahead =
        view.heading > 0
          ? (view.stops.find((s) => s > view.s + 1e-3) ?? track.length)
          : view.stops.reduce((best, s) => (s < view.s - 1e-3 ? s : best), 0);
      const room = Math.abs(ahead - view.s);
      target = Math.min(view.cruise, Math.sqrt(2 * 0.9 * room) + 0.12);
      const move = Math.min(view.speed * dt, room);
      view.s += view.heading * move;
      if (room - move < 0.02) {
        view.s = ahead;
        view.dwell = rng.range(STROLL_DWELL_S[0], STROLL_DWELL_S[1]);
        if (ahead >= track.length - 1e-3) view.heading = -1;
        else if (ahead <= 1e-3) view.heading = 1;
        target = 0;
      }
    }
    view.speed += (target - view.speed) * Math.min(1, dt * 4);
  }

  function updateStroller(view: StrollerView, dt: number): void {
    const { figure, track } = view;
    const here = track.sample(view.s, sample);
    const dist = sight.dist(here.x, here.z);
    figure.see(dist);
    if (dist > ANIMATE_RADIUS_M) return;
    stroll(view, dt);
    const p = track.sample(view.s, sample);
    const facing = Math.atan2(p.tx * view.heading, p.tz * view.heading);
    const turn = wrapAngle(facing - view.yaw);
    view.yaw += Math.sign(turn) * Math.min(Math.abs(turn), 2.6 * dt);
    figure.root.position.set(p.x, groundY(p.x, p.z), p.z);
    figure.root.rotation.y = view.yaw;
    const walking = smooth01((view.speed - 0.05) / 0.45);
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

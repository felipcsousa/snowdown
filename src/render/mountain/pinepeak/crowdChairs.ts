import { isMobileTier } from '../../quality';
import * as THREE from 'three';
import type { Rng } from '../../../simulation/Rng';
import type { ChairPose } from '../../../simulation/mountain/LiftSystem';
import { BOARD_SCALE, BOARDS, type BoardSet } from './crowdBoards';
import { JACKETS, type CrowdRig, type Sight } from './crowdFigure';
import { PROP_SCALE } from './pinepeakScale';

/**
 * Who rides which chair. A rider who boards becomes a seat on a chair; seated
 * riders are drawn as cheap instances of one frozen pose all the way up the
 * line, and reported when their chair reaches the top.
 */

/** Where the crowd reads a lift's chairs from (pinepeakLifts). */
export interface ChairFeed {
  /** Latest chair poses, same order every frame; null before the first sync. */
  poses(): readonly ChairPose[] | null;
  /** Changes whenever the poses were refreshed. */
  stamp(): number;
  /** World matrix of chair `index` as drawn (sway included). */
  chairMatrix(index: number, out: THREE.Matrix4): THREE.Matrix4;
  /** Length of the up line: chairs beyond it have unloaded (loop arc, m). */
  readonly lineLength: number;
  readonly totalLength: number;
}

export interface Seat {
  /** Which end of the chair: −1 / +1. */
  side: number;
  jacket: number;
  board: number;
}

/** A chair at the loading point: its index, or null when the lift is out of
 *  range and the chair is only assumed. */
export interface ChairAtLoad {
  chair: number | null;
}

/** Someone whose chair just reached the top, and the way it was heading. */
export interface Arrival {
  seat: Seat;
  yaw: number;
  /** Where they sat when it did (world, the seated figure's origin). */
  at: THREE.Vector3;
}

/** Seat of a chair passenger, chair frame (origin on the seat, faces −Z). */
const SEAT_X_M = 0.52;
const SEAT_Y_M = -0.66;
const SEAT_Z_M = -0.1;
/** A chair this close to the top of the line has unloaded (m). */
const UNLOAD_MARGIN_M = 2;
/** Share of the chairs on the line that carry someone at first sight. */
const PREFILL_SHARE = 0.55;
/** With nobody watching the base, this share of the chairs nobody was seen
 *  boarding leaves it occupied all the same: the top keeps receiving riders. */
const UNSEEN_BOARDING_SHARE = 0.4;
/** Without fresh chair poses (lift out of range) the line still moves (s). */
const FALLBACK_CHAIR_SEC = 5.5;
/**
 * A chair crosses the loading point part-way round the cable's loop, where
 * its arc wraps from `total` back to 0: the crossing shows as the arc jumping
 * from the last quarter of the loop straight into the first (the arc-0
 * convention — the departure end is `total`, the loading end is 0).
 */
const CROSS_PAST_SHARE = 0.75;
const CROSS_TO_SHARE = 0.25;
/** Poses older than this are no longer where the chairs are (s). */
const STALE_SEC = 1;
/** Seated riders are drawn on the chairs within this radius (m). */
const PASSENGER_RADIUS_M = isMobileTier() ? 180 : 650;
/** Most seated riders drawn at once, per person of the crowd (jacket). */
const PASSENGERS_PER_JACKET = 14;

const UP = new THREE.Vector3(0, 1, 0);
const AXIS_X = new THREE.Vector3(1, 0, 0);
const ONE = new THREE.Vector3(1, 1, 1);
const HALF_TURN = new THREE.Quaternion().setFromAxisAngle(UP, Math.PI);
const _seat = new THREE.Matrix4();
const _at = new THREE.Vector3();
const _arrived = new THREE.Matrix4();

/** World matrix of a rider seated at `side` of chair `chair` (faces the way it travels). */
export function seatMatrix(
  feed: ChairFeed,
  chair: number,
  side: number,
  out: THREE.Matrix4,
): THREE.Matrix4 {
  _seat.compose(_at.set(side * SEAT_X_M, SEAT_Y_M, SEAT_Z_M), HALF_TURN, ONE);
  return feed.chairMatrix(chair, out).multiply(_seat);
}

/** One or two strangers on a chair. */
function party(rng: Rng): Seat[] {
  const side = rng.next() < 0.5 ? 1 : -1;
  const seats: Seat[] = [
    { side, jacket: rng.int(0, JACKETS.length - 1), board: rng.int(0, BOARDS.length - 1) },
  ];
  if (rng.next() < 0.4)
    seats.push({
      side: -side,
      jacket: rng.int(0, JACKETS.length - 1),
      board: rng.int(0, BOARDS.length - 1),
    });
  return seats;
}

/** The chairs of one lift, as the crowd follows them. */
export class ChairLine {
  private readonly seats = new Map<number, Seat[]>();
  private readonly arrivals: Arrival[] = [];
  private readonly seen: ChairAtLoad = { chair: null };
  private feed: ChairFeed | null = null;
  private arcs: Float32Array | null = null;
  private stamp = Number.NaN;
  /** Seconds since the chair poses last changed. */
  private stale = 99;
  private fallback = 0;

  constructor(private readonly rng: Rng) {}

  /** The lift's chairs while their poses are current, else null. */
  live(): ChairFeed | null {
    return this.stale > STALE_SEC ? null : this.feed;
  }

  /** Riders whose chair reached the top during the last `sync`. */
  arrived(): readonly Arrival[] {
    return this.arrivals;
  }

  /** Sits a rider on `chair`. */
  board(chair: number, seat: Seat): void {
    const seats = this.seats.get(chair);
    if (seats) seats.push(seat);
    else this.seats.set(chair, [seat]);
  }

  /** A chair nobody was seen boarding may leave occupied all the same. */
  boardUnseen(chair: number): void {
    if (!this.seats.has(chair) && this.rng.next() < UNSEEN_BOARDING_SHARE)
      this.seats.set(chair, party(this.rng));
  }

  /**
   * Follows the chairs for a frame. Returns the chair that crossed the
   * loading point, if one did; `arrived()` lists who reached the top.
   */
  sync(feed: ChairFeed | null, dt: number): ChairAtLoad | null {
    this.arrivals.length = 0;
    if (feed !== this.feed) {
      // Remounted lift visuals: same line, new chairs — start over.
      this.feed = feed;
      this.arcs = null;
      this.stamp = Number.NaN;
    }
    const poses = feed?.poses() ?? null;
    if (!feed || !poses || feed.stamp() === this.stamp) {
      // Lift out of range (or not mounted yet): the line keeps its rhythm.
      this.stale += dt;
      if (this.stale <= STALE_SEC) return null;
      this.arcs = null;
      this.seats.clear();
      this.fallback += dt;
      if (this.fallback < FALLBACK_CHAIR_SEC) return null;
      this.fallback = 0;
      this.seen.chair = null;
      return this.seen;
    }
    this.stamp = feed.stamp();
    this.stale = 0;
    let crossed = -1;
    if (!this.arcs || this.arcs.length !== poses.length) {
      // First sight of the line: some chairs are already carrying people up.
      this.arcs = new Float32Array(poses.length);
      this.seats.clear();
      poses.forEach((pose, i) => {
        if (pose.arc < 8 || pose.arc > feed.lineLength - 8) return;
        if (this.rng.next() < PREFILL_SHARE) this.seats.set(i, party(this.rng));
      });
    } else {
      const total = feed.totalLength;
      for (let i = 0; i < poses.length; i++) {
        if (this.arcs[i]! > total * CROSS_PAST_SHARE && poses[i]!.arc < total * CROSS_TO_SHARE)
          crossed = i;
      }
    }
    for (let i = 0; i < poses.length; i++) this.arcs[i] = poses[i]!.arc;
    for (const [chair, seats] of this.seats) {
      if (poses[chair]!.arc <= feed.lineLength - UNLOAD_MARGIN_M) continue;
      this.seats.delete(chair);
      for (const seat of seats)
        this.arrivals.push({
          seat,
          yaw: poses[chair]!.yaw,
          at: new THREE.Vector3().setFromMatrixPosition(
            seatMatrix(feed, chair, seat.side, _arrived),
          ),
        });
    }
    if (crossed < 0) return null;
    this.seen.chair = crossed;
    return this.seen;
  }

  /** Every occupied chair near the camera: its seats and index. */
  *occupied(sight: Sight): Generator<[chair: number, seats: readonly Seat[], feed: ChairFeed]> {
    const feed = this.live();
    const poses = feed?.poses();
    if (!feed || !poses) return;
    for (const [chair, seats] of this.seats) {
      const pose = poses[chair];
      if (pose && sight.dist(pose.position.x, pose.position.z) <= PASSENGER_RADIUS_M)
        yield [chair, seats, feed];
    }
  }
}

/** Seated riders, with independently phased skeletal poses on instanced meshes. */
export class Passengers {
  private readonly meshes: THREE.InstancedMesh[] = [];
  private readonly geometries: THREE.BufferGeometry[] = [];
  /** Board hanging off the front boot of a seated rider, in the seat frame. */
  private readonly dangle = new THREE.Matrix4();
  private readonly seat = new THREE.Matrix4();
  private readonly scratch = new THREE.Matrix4();
  private boardsUsed = 0;
  private elapsed = 0;
  private morph: THREE.Mesh | null = null;
  private readonly feet: THREE.Vector3[] = [];
  private readonly foot = new THREE.Vector3();
  private readonly animatedDangle = new THREE.Matrix4();

  /** How many board slots the passengers need. */
  static readonly SLOTS = PASSENGERS_PER_JACKET * JACKETS.length;

  constructor(
    private readonly rig: CrowdRig,
    private readonly boards: BoardSet,
    /** First board slot the passengers own. */
    private readonly slot0: number,
    group: THREE.Group,
  ) {
    // One instanced mesh per person the crowd can be (their own model, or
    // the rider in their jacket): whoever sits down stays who they were.
    let first: THREE.Vector3 | null = null;
    for (let kind = 0; kind < rig.kinds; kind++) {
      const seated = rig.bake('seated', 0, kind);
      if (!seated) return;
      if (!first) {
        first = seated.frontFoot.clone().applyMatrix4(rig.bodyLocal);
        this.feet.push(first);
      }
      // Sample the authored seated skeleton, then interpolate per instance on
      // the GPU: hips stay on the seat while neck, spine and knees move.
      seated.geometry.morphAttributes.position = [];
      seated.geometry.morphAttributes.normal = [];
      for (const phase of [0.25, 0.5, 0.75]) {
        const pose = rig.bake('seated', phase, kind);
        if (!pose) continue;
        // (Everyone shares the skeleton: the first person's boots are everyone's.)
        if (kind === 0) this.feet.push(pose.frontFoot.clone().applyMatrix4(rig.bodyLocal));
        seated.geometry.morphAttributes.position.push(
          pose.geometry.getAttribute('position').clone(),
        );
        seated.geometry.morphAttributes.normal.push(pose.geometry.getAttribute('normal').clone());
        pose.geometry.dispose();
      }
      this.geometries.push(seated.geometry);
      this.morph ??= new THREE.Mesh(seated.geometry, seated.material);
      const mesh = new THREE.InstancedMesh(seated.geometry, seated.material, PASSENGERS_PER_JACKET);
      // Allocate morph rows at capacity before visibility changes count.
      mesh.setMorphAt(0, this.morph);
      mesh.count = 0;
      mesh.castShadow = false;
      // Instances ride chairs all along the line: no one sphere bounds them.
      mesh.frustumCulled = false;
      this.meshes.push(mesh);
      group.add(mesh);
    }
    if (!first) return;
    const foot = first;
    // Deck pointing forward (+Z of the seat frame), nose dipping, the front
    // binding under the boot.
    this.dangle.compose(
      new THREE.Vector3(foot.x, foot.y - 0.14 * PROP_SCALE, foot.z + 0.2 * PROP_SCALE),
      new THREE.Quaternion()
        .setFromAxisAngle(AXIS_X, 0.6)
        .multiply(new THREE.Quaternion().setFromAxisAngle(UP, -Math.PI / 2)),
      BOARD_SCALE,
    );
  }

  /** Draws whoever is riding up, on the chairs near the camera. */
  draw(lines: readonly ChairLine[], sight: Sight, dt: number): void {
    this.elapsed += dt;
    for (const mesh of this.meshes) mesh.count = 0;
    let used = 0;
    if (this.meshes.length > 0) {
      for (const line of lines) {
        for (const [chair, seats, feed] of line.occupied(sight)) {
          for (const seat of seats) {
            const mesh = this.meshes[seat.jacket % this.meshes.length]!;
            if (mesh.count >= PASSENGERS_PER_JACKET) continue;
            seatMatrix(feed, chair, seat.side, this.seat);
            const phase =
              ((((this.elapsed / 4 + chair * 0.618 + seat.side * 0.17) % 1) + 1) % 1) *
              this.feet.length;
            const from = Math.floor(phase);
            const to = (from + 1) % this.feet.length;
            const t = phase - from;
            const influences = this.morph?.morphTargetInfluences;
            if (influences && this.morph) {
              influences.fill(0);
              if (from > 0) influences[from - 1] = 1 - t;
              if (to > 0) influences[to - 1] = t;
              mesh.setMorphAt(mesh.count, this.morph);
            }
            this.foot.copy(this.feet[from]!).lerp(this.feet[to]!, t).sub(this.feet[0]!);
            this.animatedDangle.copy(this.dangle);
            this.animatedDangle.elements[12]! += this.foot.x;
            this.animatedDangle.elements[13]! += this.foot.y;
            this.animatedDangle.elements[14]! += this.foot.z;
            mesh.setMatrixAt(
              mesh.count++,
              this.scratch.multiplyMatrices(this.seat, this.rig.bodyLocal),
            );
            if (used >= Passengers.SLOTS) continue;
            const slot = this.slot0 + used++;
            this.boards.place(slot, this.scratch.multiplyMatrices(this.seat, this.animatedDangle));
            this.boards.colour(slot, seat.board);
          }
        }
      }
    }
    for (const mesh of this.meshes) {
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.morphTexture) mesh.morphTexture.needsUpdate = true;
    }
    for (let i = used; i < this.boardsUsed; i++) this.boards.hide(this.slot0 + i);
    this.boardsUsed = used;
  }

  dispose(): void {
    for (const geometry of this.geometries) geometry.dispose();
    for (const mesh of this.meshes) mesh.dispose();
  }
}

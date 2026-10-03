import * as THREE from 'three';
import type { LiftDefinition } from '../../../simulation/mountain/MountainDefinition';
import { LIFT_HUB_AHEAD_M, LIFT_STATION_HUB_BACK_M } from '../../../simulation/mountain/LiftLoop';
import {
  PRIORITY_LANE,
  STATION_QUEUE_FENCES,
  liftStationCentre,
} from '../../../simulation/mountain/pinepeak/pinepeakLayout';
import type { ObstacleColliderBuilder } from './pinepeakColliders';
import { liftEndpoints } from './pinepeakNodes';

/**
 * Chairlift terminals (tools/blender/lift_station.py) — where they stand.
 *
 * The template is authored so the runtime only has to solve one thing: put
 * its bullwheel hub where the lift's rope loop turns. Blender frame: origin
 * on the ground at the footprint centre, hub at (0, −4.3, 2.8), nose (+Y →
 * glTF −Z) toward the line, loading point 12 m ahead of the hub. In glTF axes
 * the hub is therefore (0, CABLE_Z, HUB_BACK) from the root, and the same
 * `faceYaw` the old terminal used (yaw at the top station, yaw + π at the
 * bottom) turns the nose toward the loading point.
 *
 * Heights: the simulated rope at a station is ground + 1 + seatDropM =
 * ground + 2.8 (pinepeakMountain.computeLiftPath) and the station is authored
 * with its cable at 2.8, so the hub takes the loading point's rope height and
 * the root lands on the ground under the loading point. No sim
 * change: the chairs and the rope path are untouched; only the (render-only)
 * bullwheel moved down to the rope's height.
 *
 * Placement is DATA derived from the lift definition, shared by the visuals
 * (pinepeakLifts) and the obstacle colliders (pinepeakWorld), so what you see
 * is what you hit.
 */

/** Cable height above the station's ground (lift_station.CABLE_Z). */
export const STATION_CABLE_Z_M = 2.8;
/**
 * The template rides this far above the flattened pad. The terrain under the
 * apron is exactly level with the loading point's ground, so a slab lying ON
 * it would z-fight; a hair above reads as a poured pad (the slab is 12 cm
 * thick, its own edge is bevelled).
 */
export const STATION_LIFT_M = 0.06;
/** Hub → root along the nose axis — the canonical contract lives in
 *  LiftLoop (LIFT_STATION_HUB_BACK_M); this alias keeps the template-frame
 *  name the colliders and tests read. */
export const STATION_HUB_BACK_M = LIFT_STATION_HUB_BACK_M;
/** Hub → loading point along the line — canonical (LiftLoop.LIFT_HUB_AHEAD_M). */
export const STATION_LOAD_AHEAD_M = LIFT_HUB_AHEAD_M;

export interface StationPlacement {
  isTop: boolean;
  /**
   * −1 when the lift's return rope runs to the right of travel: the template
   * is authored for a return rope LEFT of travel, so it is mirrored across X
   * to keep its lanes on the up-rope side. See `stationLaneSide`.
   */
  mirror: 1 | -1;
  /** Yaw of the template: its nose (−Z) then points at the loading point. */
  faceYaw: number;
  /** Bullwheel hub, world space (at the rope's height). */
  hub: THREE.Vector3;
  /** Template origin: on the ground at the footprint centre. */
  root: THREE.Vector3;
  /** Loading point of the up rope, world space. */
  loading: THREE.Vector3;
}

/** The two stations of a lift: bottom first, then top. */
export function liftStationPlacements(
  lift: LiftDefinition,
  cableGapM: number,
): [StationPlacement, StationPlacement] {
  const { a: first, b: last } = liftEndpoints(lift);
  const mirror = lift.returnSide ?? 1;
  const yaw = Math.atan2(last.x - first.x, last.z - first.z);
  const place = (
    station: { x: number; y: number; z: number },
    isTop: boolean,
  ): StationPlacement => {
    const faceYaw = isTop ? yaw : yaw + Math.PI;
    // The root IS the footprint centre: the same canonical placement the
    // terrain bake flattens a pad under (liftStationCentre), on the ground
    // under the loading point's rope height.
    const centre = liftStationCentre(first, last, mirror, isTop, cableGapM);
    const root = new THREE.Vector3(
      centre.x,
      station.y - STATION_CABLE_Z_M + STATION_LIFT_M,
      centre.z,
    );
    // The bullwheel hub sits a wheel's run-out beyond the centre, toward the
    // line, at the rope's height — the rider and the chase camera stay in
    // open air beyond the loading point.
    const hub = new THREE.Vector3(
      root.x + Math.sin(faceYaw) * STATION_HUB_BACK_M,
      station.y,
      root.z + Math.cos(faceYaw) * STATION_HUB_BACK_M,
    );
    return {
      isTop,
      mirror,
      faceYaw,
      hub,
      root,
      loading: new THREE.Vector3(station.x, station.y, station.z),
    };
  };
  return [place(first, false), place(last, true)];
}

/**
 * Solid parts, template frame (Blender: x across, +y toward the line).
 * Mirrors lift_station.py: columns (COL_X, COL_Y_ALL), the glazed side walls
 * of the rear bay, the back wall, the drive house, the roof and the operator's
 * cabin. Everything low stays outside the lanes (|x| in 1.45..3.75) and the
 * wheel's swept annulus (r 1.3..3.9 about the hub): the only things under
 * the roof in the chairs' way are the wheel and its pedestal. The queue maze,
 * turnstiles, chute rails and fences are NOT solid: the queue side and the
 * unload ramp stay open.
 */
export const STATION_SOLIDS = {
  /** Column centre line, section, and where they stand (both sides). */
  columns: { x: 4.35, size: 0.4, height: 5.5, ys: [-8.5, -5.4, -1.8, 1.8, 5.3] },
  /** No +X column at y = 1.8 on the TOP station: the chute opens there. */
  topOmitted: [[4.35, 1.8]],
  /** Glazed side walls of the rear bay (both sides): x, y0..y1, thickness. */
  sideWalls: { x: 4.47, y0: -8.5, y1: -5.4, thickness: 0.16, height: 5.5 },
  backWall: { y: -9.0, width: 10.4, thickness: 0.3, height: 5.6 },
  drive: { x: 0, y: -10.6, width: 6.4, length: 2.9, height: 3.4 },
  /** Wheel pedestal / plinth about the hub (template y = HUB_Y). */
  pedestal: { radius: 1.05, height: 2.4 },
  /** The roof slab, over the lanes: underside 5.5 at the eave. */
  roof: { x: 0, y: -1.85, width: 11.2, length: 15.1, z0: 5.5, z1: 8.2 },
  /** The operator's cabin: BASE on the loading (−X) side, TOP on the +X side
   *  beside the chute. Template-frame x/y extents (m). */
  hut: {
    base: { x: -6.9, y: 9.4, width: 2.8, length: 3.3, height: 2.5 },
    top: { x: 8.0, y: 8.0, width: 2.8, length: 3.3, height: 2.5 },
  },
} as const;

/**
 * Outer fences of the BASE station's queue, template frame, as axis-aligned
 * runs [x0, y0, x1, y1]: the maze's three walls (its bottom one leaves the
 * entry portal open), the pen's outer fence either side of the player's gate,
 * the pen's top rail either side of the hut, and the fence between the queue
 * and the lane. Every number comes from the single fence table
 * (STATION_QUEUE_FENCES, which mirrors lift_station.py `ground`); the
 * lane-side maze wall and that lane fence are one straight run.
 */
const { maze, entryWallX, penTopY, hutRailX1, penHeadRail, laneFenceTopY } = STATION_QUEUE_FENCES;
export const QUEUE_FENCES: ReadonlyArray<readonly [number, number, number, number]> = [
  [maze.x0, maze.y0, maze.x0, maze.y1],
  [entryWallX, maze.y0, maze.x1, maze.y0],
  [maze.x1, maze.y0, maze.x1, laneFenceTopY],
  [maze.x0, maze.y1, maze.x0, PRIORITY_LANE.gate.y0],
  [maze.x0, PRIORITY_LANE.gate.y1, maze.x0, penTopY],
  [maze.x0, penTopY, hutRailX1, penTopY],
  [penHeadRail.x0, penTopY, penHeadRail.x1, penTopY],
];
const FENCE_THICKNESS_M = 0.12;
const FENCE_HEIGHT_M = 1.05;

/** Hub, template frame (lift_station.WHEEL_Y). */
export const STATION_HUB_Y = -STATION_HUB_BACK_M;

/**
 * Centre of the LOAD/UNLOAD plate, template frame, as glTF (x, y, −z) — the
 * Blender literal lives in lift_station.SIGN_PIVOT. The board ships as a node
 * of its own whose origin is this point, so a mirrored station can counter-
 * mirror the sign about the plate's own centre: the plate is symmetric about
 * that point and stays exactly where it is on the facade, while the letters,
 * which are not, read the right way round. Above the roof line, so it has no
 * collider (see STATION_SOLIDS).
 */
export const STATION_SIGN_PIVOT = [0, 6.3, -5.77] as const;

/** Template (x across, y toward the line) → world XZ offset for a station. */
function toWorld(st: StationPlacement, bx: number, by: number): [number, number] {
  // Mirror across X (return rope on the right), Blender (x, y) → glTF
  // (x, −y), then R(faceYaw) about Y.
  const s = Math.sin(st.faceYaw);
  const c = Math.cos(st.faceYaw);
  const x = bx * st.mirror;
  return [x * c - by * s, -x * s - by * c];
}

/**
 * Which template side (Blender +X or −X, BEFORE mirroring) carries the up rope
 * — the loading lane at a bottom station, the arriving/unloading lane at a top
 * one. Derivation: with the return rope to the left of travel (l), the up rope
 * is half a gap to the right of the station's centre line (−l). At a TOP
 * station faceYaw = yaw, so template +X = (cos yaw, −sin yaw) = −l: the up
 * lane is +X. At a BOTTOM station faceYaw = yaw + π, so +X = +l: the up lane
 * is −X. Mirrored lifts (return rope on the right) swap sides on the ground,
 * not in the template.
 */
export function stationLaneSide(isTop: boolean): 1 | -1 {
  return isTop ? 1 : -1;
}

/** Solid footprints of one station, template frame: [x, y, w, l, h] boxes
 *  (base at the ground) — the shared list of the colliders and the tests. */
export function stationSolidBoxes(isTop: boolean): Array<[number, number, number, number, number]> {
  const { columns, topOmitted, sideWalls, backWall, drive, roof, hut } = STATION_SOLIDS;
  const boxes: Array<[number, number, number, number, number]> = [];
  for (const sx of [-1, 1]) {
    for (const y of columns.ys) {
      if (isTop && topOmitted.some(([ox, oy]) => ox === sx * columns.x && oy === y)) continue;
      boxes.push([sx * columns.x, y, columns.size, columns.size, columns.height]);
    }
    boxes.push([
      sx * sideWalls.x,
      (sideWalls.y0 + sideWalls.y1) / 2,
      sideWalls.thickness,
      sideWalls.y1 - sideWalls.y0,
      sideWalls.height,
    ]);
  }
  boxes.push([0, backWall.y, backWall.width, backWall.thickness, backWall.height]);
  boxes.push([drive.x, drive.y, drive.width, drive.length, drive.height]);
  const h = isTop ? hut.top : hut.base;
  boxes.push([h.x, h.y, h.width, h.length, h.height]);
  // The roof only matters to anything that flies: it starts above the chairs.
  boxes.push([roof.x, roof.y, roof.width, roof.length, roof.z1 - roof.z0]);
  return boxes;
}

/** Columns, walls, drive house, pedestal, roof and cabin of every station,
 *  as obstacle colliders. */
export function addStationColliders(
  builder: ObstacleColliderBuilder,
  lifts: readonly LiftDefinition[],
  cableGapM: number,
): void {
  const { pedestal, roof } = STATION_SOLIDS;
  for (const lift of lifts) {
    for (const st of liftStationPlacements(lift, cableGapM)) {
      const at = (bx: number, by: number): [number, number] => stationPoint(st, bx, by);
      const boxes = stationSolidBoxes(st.isTop);
      boxes.forEach(([bx, by, w, l, h], i) => {
        const [x, z] = at(bx, by);
        // The roof is the last box: it starts above the chairs, not on the ground.
        const isRoof = i === boxes.length - 1;
        builder.addBox(x, st.root.y + (isRoof ? roof.z0 : 0), z, w, h, l, st.faceYaw);
      });
      // The queue's outer fences (BASE): the maze and the pen are entered by
      // their portal and gates, not ridden through. The baffles inside stay
      // soft — the crowd's own shuffle is not a collision problem.
      if (!st.isTop) {
        for (const [x0, y0, x1, y1] of QUEUE_FENCES) {
          const [fx, fz] = at((x0 + x1) / 2, (y0 + y1) / 2);
          builder.addBox(
            fx,
            st.root.y,
            fz,
            Math.abs(x1 - x0) + FENCE_THICKNESS_M,
            FENCE_HEIGHT_M,
            Math.abs(y1 - y0) + FENCE_THICKNESS_M,
            st.faceYaw,
          );
        }
      }
      const [hx, hz] = at(0, STATION_HUB_Y);
      builder.addPrism(hx, st.root.y, hz, pedestal.radius, pedestal.height, 8);
    }
  }
}

/** World XZ of a template-frame point (tests, placement checks). */
export function stationPoint(st: StationPlacement, bx: number, by: number): [number, number] {
  const [dx, dz] = toWorld(st, bx, by);
  return [st.root.x + dx, st.root.z + dz];
}

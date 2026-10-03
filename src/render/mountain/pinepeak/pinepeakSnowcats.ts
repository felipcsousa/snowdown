import * as THREE from 'three';
import { bakeTemplate, type MeshTemplate } from './pinepeakLibrary';

/**
 * Parked piste groomers (tools/blender/snowcat.py): static set dressing, a
 * handful of hand-placed machines where a resort keeps its cats — beside the
 * base village station and at the mid-mountain lift tops — rather than
 * scattered: a groomer is a landmark, not scatter.
 *
 * The spots are DATA on purpose: pinepeakWorld.placePinePeakScenery reads the
 * same list to bake the obstacle colliders (and to keep trees clear), so what
 * you see is what you hit. The template's blade is at the front, Blender −Y →
 * glTF +Z, so `yaw: 0` points the nose at +Z (uphill, project-wide) and
 * `yaw: Math.PI` at −Z (down the fall line, the way a parked cat is left).
 */

export interface SnowcatSpot {
  x: number;
  z: number;
  yaw: number;
}

/** How far the tracks sink into the snow (their grousers bite). */
const SINK_M = 0.06;

/** Collider box (footprint centre; blade to tiller, tracks to beacon). */
export const SNOWCAT_BOX = { width: 4.1, depth: 9.9, height: 3.0 } as const;

export const SNOWCATS: readonly SnowcatSpot[] = [
  // Summit Express base: well west of the station and its queue, on the
  // village side, nose down the fall line.
  { x: 106, z: -778, yaw: Math.PI - 0.25 },
  // Ridge Lift base: beyond the queue pad, clear of the Village Descent.
  { x: 973, z: -214, yaw: Math.PI + 0.35 },
  // Pine Lift top (mid-mountain): on the flat behind the station, the side
  // the return rope runs — the unload ramp and the cat-track it feeds leave
  // from the other one.
  { x: -555, z: 614, yaw: Math.PI + 0.52 },
];

/** Ground height the collider box stands on: the lowest under the footprint. */
export function snowcatBaseY(spot: SnowcatSpot, groundY: (x: number, z: number) => number): number {
  const fx = Math.sin(spot.yaw);
  const fz = Math.cos(spot.yaw);
  let low = Infinity;
  for (const a of [-0.5, 0, 0.5]) {
    for (const b of [-0.5, 0.5]) {
      const la = a * SNOWCAT_BOX.depth;
      const lb = b * SNOWCAT_BOX.width;
      low = Math.min(low, groundY(spot.x + fx * la + fz * lb, spot.z + fz * la - fx * lb));
    }
  }
  return low - SINK_M;
}

/**
 * World matrix of a parked cat: on the ground at the spot, tilted to the
 * terrain plane under the tracks (a cat parks along the slope, not level).
 */
export function snowcatMatrix(
  spot: SnowcatSpot,
  groundY: (x: number, z: number) => number,
  out = new THREE.Matrix4(),
): THREE.Matrix4 {
  const fx = Math.sin(spot.yaw);
  const fz = Math.cos(spot.yaw);
  const half = SNOWCAT_BOX.depth * 0.32; // about the track unit's ends
  const side = SNOWCAT_BOX.width * 0.34; // about the track centrelines
  const at = (a: number, b: number): number =>
    groundY(spot.x + fx * a + fz * b, spot.z + fz * a - fx * b);
  const front = at(half, 0);
  const back = at(-half, 0);
  const right = at(0, side);
  const left = at(0, -side);
  // Ground normal from the two slopes (along the heading, across it).
  const along = (front - back) / (2 * half);
  const across = (right - left) / (2 * side);
  const normal = new THREE.Vector3(
    -(along * fx + across * fz),
    1,
    -(along * fz - across * fx),
  ).normalize();
  const q = new THREE.Quaternion()
    .setFromUnitVectors(new THREE.Vector3(0, 1, 0), normal)
    .multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(0, spot.yaw, 0)));
  return out.compose(
    new THREE.Vector3(spot.x, (front + back + right + left) / 4 - SINK_M, spot.z),
    q,
    new THREE.Vector3(1, 1, 1),
  );
}

export interface SnowcatVisuals {
  group: THREE.Group;
  dispose(): void;
}

/** Bakes every spot into one static mesh per material (a few draw calls). */
export function buildSnowcats(
  template: MeshTemplate,
  groundY: (x: number, z: number) => number,
): SnowcatVisuals {
  const group = new THREE.Group();
  group.name = 'pinepeak-snowcats';
  const matrices = SNOWCATS.map((spot) => snowcatMatrix(spot, groundY));
  for (const mesh of bakeTemplate(template, matrices)) group.add(mesh);
  return {
    group,
    dispose() {
      for (const child of group.children) {
        if (child instanceof THREE.Mesh) child.geometry.dispose();
      }
      group.removeFromParent();
    },
  };
}

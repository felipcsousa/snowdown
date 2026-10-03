import * as THREE from 'three';
import {
  PRIORITY_LANE,
  STATION_QUEUE_FENCES,
} from '../../../simulation/mountain/pinepeak/pinepeakLayout';

/**
 * The player's side gate into a base station's pen. The station model
 * (tools/blender/lift_station.py) fences the pen's outer side in one run, so
 * the gate is cut here, when the library is read: the fence run along the
 * pen's outer side is dropped from the model's ground mesh, and a portal
 * (two posts and a header board, like the maze's own) is drawn where the
 * lane goes in. Template frame as glTF: x = across, y = up, z = −(toward the
 * line).
 *
 * If the model ever ships its own gate, the cut finds nothing and this file
 * goes away.
 */

/** The pen's outer fence run, template frame: x of the fence and its y span
 *  (STATION_QUEUE_FENCES: from the maze's turnstile row up to the hut rail —
 *  the one continuous run the template models). */
const FENCE_X = PRIORITY_LANE.gate.x;
const FENCE_Y0 = STATION_QUEUE_FENCES.maze.y1;
const FENCE_Y1 = STATION_QUEUE_FENCES.penTopY;
/** A fence is thin: posts and rails stay within this of its line (m). */
const FENCE_HALF_THICKNESS_M = 0.12;
/** …from the ground (the slabs are far wider than a fence) to post height. */
const FENCE_Z0 = -0.2;
const FENCE_Z1 = 1.4;
/** The run's end posts are kept (they also end the neighbouring runs). */
const END_POST_KEEP_M = 0.2;

/**
 * Drops the pen's outer fence run from a station ground mesh (in place).
 * Returns the number of triangles removed.
 */
export function cutPenFence(ground: THREE.Object3D): number {
  let removed = 0;
  const v = new THREE.Vector3();
  ground.updateWorldMatrix(true, true);
  const toTemplate = new THREE.Matrix4().copy(ground.matrixWorld).invert();
  const local = new THREE.Matrix4();
  ground.traverse((node) => {
    if (!(node instanceof THREE.Mesh)) return;
    const geometry = node.geometry as THREE.BufferGeometry;
    const index = geometry.getIndex();
    const position = geometry.getAttribute('position');
    if (!index || !position) return;
    local.multiplyMatrices(toTemplate, node.matrixWorld);
    const onRun = (i: number): { y: number } | null => {
      v.fromBufferAttribute(position, i).applyMatrix4(local);
      const by = -v.z;
      const inside =
        Math.abs(v.x - FENCE_X) <= FENCE_HALF_THICKNESS_M &&
        v.y >= FENCE_Z0 &&
        v.y <= FENCE_Z1 &&
        by >= FENCE_Y0 - FENCE_HALF_THICKNESS_M &&
        by <= FENCE_Y1 + FENCE_HALF_THICKNESS_M;
      return inside ? { y: by } : null;
    };
    const kept: number[] = [];
    for (let t = 0; t < index.count; t += 3) {
      const ids = [index.getX(t), index.getX(t + 1), index.getX(t + 2)];
      const hits = ids.map(onRun);
      let drop = hits.every((h) => h !== null);
      if (drop) {
        const ys = hits.map((h) => h!.y);
        const lo = Math.min(...ys);
        const hi = Math.max(...ys);
        const rail = hi - lo > 1;
        // A post standing at either end of the run stays.
        const endPost =
          !rail && (hi < FENCE_Y0 + END_POST_KEEP_M || lo > FENCE_Y1 - END_POST_KEEP_M);
        if (endPost) drop = false;
      }
      if (drop) removed++;
      else kept.push(...ids);
    }
    if (kept.length !== index.count) geometry.setIndex(kept);
  });
  return removed;
}

const POST_HEIGHT_M = 2.3;
const POST_RADIUS_M = 0.07;

/**
 * The gate's portal, template frame (glTF axes), as plain geometry in two
 * colours: steel posts and what closes the fence either side of them, and
 * the orange header board the lane goes under.
 */
export function gatePortalGeometry(): { steel: THREE.BufferGeometry; board: THREE.BufferGeometry } {
  const { x, y0, y1 } = PRIORITY_LANE.gate;
  const parts: THREE.BufferGeometry[] = [];
  const place = (g: THREE.BufferGeometry, bx: number, by: number, bz: number) =>
    g.translate(bx, bz, -by);
  for (const y of [y0, y1]) {
    const post = new THREE.CylinderGeometry(POST_RADIUS_M, POST_RADIUS_M, POST_HEIGHT_M, 6);
    parts.push(place(post, x, y, POST_HEIGHT_M / 2));
  }
  // The fence goes on either side of the gate: two rails per side.
  for (const [a, b] of [
    [FENCE_Y0, y0],
    [y1, FENCE_Y1],
  ] as const) {
    for (const z of [1.02, 0.56]) {
      const rail = new THREE.BoxGeometry(0.05, 0.05, b - a);
      parts.push(place(rail, x, (a + b) / 2, z));
    }
  }
  const steel = mergeBoxes(parts);
  const header = new THREE.BoxGeometry(0.14, 0.5, y1 - y0 + 0.5);
  place(header, x, (y0 + y1) / 2, POST_HEIGHT_M);
  return { steel, board: mergeBoxes([header]) };
}

/** Non-indexed position + normal: what a template's extra pieces carry. */
function mergeBoxes(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const merged = new THREE.BufferGeometry();
  const positions: number[] = [];
  const normals: number[] = [];
  for (const part of parts) {
    const g = part.index ? part.toNonIndexed() : part;
    positions.push(...(g.getAttribute('position').array as Float32Array));
    normals.push(...(g.getAttribute('normal').array as Float32Array));
    if (g !== part) g.dispose();
    part.dispose();
  }
  merged.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  merged.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  return merged;
}

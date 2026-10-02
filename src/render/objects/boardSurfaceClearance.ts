import * as THREE from 'three';
import type { Vec3 } from '../../simulation/state/Vec3';

export type BoardSurfaceProbe = (
  origin: Vec3,
  direction: Vec3,
  maxDistance: number,
) => number | null;
const DOWN = { x: 0, y: -1, z: 0 };

/** The vertical capsule cannot represent a long, banked board across a
 * crease. Retain physical motion and lift the drawn rider just enough to
 * clear the real ground/park under its deck, including interpolation lag.
 * Call only while riding grounded; jumps and carried boards keep their pose. */
export class BoardSurfaceClearance {
  private readonly point = new THREE.Vector3();

  apply(root: THREE.Object3D, board: THREE.Object3D, probe: BoardSurfaceProbe): number {
    root.updateWorldMatrix(true, true);
    let lift = 0;
    // Includes the wider procedural fallback and room for shader deck flex.
    for (const along of [-0.86, -0.43, 0, 0.43, 0.86]) {
      for (const across of [-0.17, 0, 0.17]) {
        this.point.set(across, -0.775, along).applyMatrix4(board.matrixWorld);
        this.point.y += 0.6;
        const distance = probe(this.point, DOWN, 1.2);
        if (distance !== null && Number.isFinite(distance)) {
          lift = Math.max(lift, 0.6 + 0.03 - distance);
        }
      }
    }
    // A nearby higher ledge must not pull the avatar up onto that ledge.
    lift = Math.min(0.35, lift);
    root.position.y += lift;
    return lift;
  }
}

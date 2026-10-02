import * as THREE from 'three';
import type { Vec3 } from '../../../simulation/state/Vec3';
import { PROP_SCALE } from './pinepeakScale';

/**
 * A floating marker over each place the rider can interact with (the
 * instructors, the lodge's door, the guide): "there is something for you
 * here", readable from across the piste. One small unlit mesh each (a
 * handful), bobbing and turning slowly.
 */
export interface InstructorMarks {
  group: THREE.Group;
  update(): void;
  dispose(): void;
}

/** Height of the marker over the snow (m): above the figure's head. */
const MARK_HEIGHT_M = 2.9 * PROP_SCALE;
const MARK_COLOR = 0xffb347;

export function buildInstructorMarks(spots: readonly Vec3[]): InstructorMarks {
  const group = new THREE.Group();
  group.name = 'pinepeak-instructor-marks';
  const geometry = new THREE.OctahedronGeometry(0.34);
  geometry.scale(1, 1.5, 1);
  const material = new THREE.MeshBasicMaterial({ color: MARK_COLOR });
  const marks = spots.map((spot) => {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.set(spot.x, spot.y + MARK_HEIGHT_M, spot.z);
    group.add(mesh);
    return { mesh, baseY: mesh.position.y };
  });
  return {
    group,
    update() {
      const t = performance.now() / 1000;
      for (const mark of marks) {
        mark.mesh.position.y = mark.baseY + Math.sin(t * 2) * 0.12;
        mark.mesh.rotation.y = t * 1.2;
      }
    },
    dispose() {
      geometry.dispose();
      material.dispose();
      group.removeFromParent();
    },
  };
}

import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { applyAssetSurface } from './assetSurfaces';
import * as THREE from 'three';
import { AMBIENT_SPOTS, ambientMatrix } from './pinepeakAmbientProps';
import type { ObstacleColliderBuilder } from './pinepeakColliders';

/** Patrol sleds: open rescue tub, mattress, restraint straps and tow handles. */
function sledParts() {
  const parts: Array<{ geometry: THREE.BufferGeometry; color: number }> = [];
  const box = (
    w: number,
    h: number,
    d: number,
    x: number,
    y: number,
    z: number,
    color: number,
    pitch = 0,
  ) => {
    const geometry = new RoundedBoxGeometry(w, h, d, 1, Math.min(0.025, w / 5, h / 5, d / 5));
    geometry.rotateX(pitch);
    geometry.translate(x, y, z);
    parts.push({ geometry, color });
  };
  box(0.82, 0.12, 2.12, 0, 0.16, 0, 0xa83e31);
  for (const side of [-1, 1]) {
    box(0.08, 0.22, 2.16, side * 0.42, 0.3, 0, 0xda533c);
    box(0.065, 0.05, 1.96, side * 0.29, 0.065, -0.04, 0x36434b);
    box(0.045, 0.045, 1.23, side * 0.32, 0.38, 1.62, 0x7d8b92, -0.16);
    box(0.09, 0.09, 0.28, side * 0.32, 0.48, 2.14, 0x293238);
  }
  box(0.9, 0.25, 0.18, 0, 0.31, 1.05, 0xda533c, -0.25);
  box(0.9, 0.25, 0.12, 0, 0.28, -1.07, 0xda533c);
  box(0.65, 0.09, 1.7, 0, 0.26, -0.04, 0x37464f);
  for (const z of [-0.5, 0.22, 0.7]) {
    box(0.79, 0.035, 0.075, 0, 0.335, z, 0xd8c8a8);
    box(0.09, 0.045, 0.1, 0, 0.36, z, 0x65717a);
  }
  box(0.045, 0.02, 0.17, 0, 0.451, 1.08, 0xf1f1e6);
  box(0.17, 0.02, 0.045, 0, 0.451, 1.08, 0xf1f1e6);
  return parts;
}

/** Exact same tilted geometry is used by Rapier and rendering. */
export function addRescueSledColliders(
  builder: ObstacleColliderBuilder,
  groundY: (x: number, z: number) => number,
) {
  const parts = sledParts();
  for (const spot of AMBIENT_SPOTS.filter((p) => p.kind === 'toboggan')) {
    const matrix = ambientMatrix(spot, groundY);
    for (const part of parts) builder.addGeometry(part.geometry, matrix);
  }
  parts.forEach((p) => p.geometry.dispose());
}
export function buildRescueSleds(groundY: (x: number, z: number) => number) {
  const group = new THREE.Group();
  group.name = 'pinepeak-rescue-sleds';
  const parts = sledParts();
  const materials = new Map<number, THREE.MeshStandardMaterial>();
  for (const spot of AMBIENT_SPOTS.filter((p) => p.kind === 'toboggan')) {
    const sled = new THREE.Group();
    sled.matrixAutoUpdate = false;
    sled.matrix.copy(ambientMatrix(spot, groundY));
    for (const part of parts) {
      let material = materials.get(part.color);
      if (!material) {
        material = new THREE.MeshStandardMaterial({ color: part.color, roughness: 0.72 });
        applyAssetSurface(
          material,
          part.color === 0x37464f || part.color === 0xd8c8a8
            ? 'fabric'
            : part.color === 0x293238
              ? 'rubber'
              : 'metal',
          3,
        );
        materials.set(part.color, material);
      }
      const mesh = new THREE.Mesh(part.geometry, material);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      sled.add(mesh);
    }
    group.add(sled);
  }
  return {
    group,
    dispose() {
      parts.forEach((p) => p.geometry.dispose());
      materials.forEach((m) => m.dispose());
      group.removeFromParent();
    },
  };
}

import * as THREE from 'three';

/**
 * Cumulus field (dream-loop LOW-POLY pivot): discrete puffy flat-bottomed
 * clouds scattered around the massif between the peaks and the far Andes —
 * the old fbm "sea of clouds" plane read as a fog band; the target wants
 * clouds that read as individual shapes. One InstancedMesh of icosahedron
 * puffs merged into clusters (deterministic placement, no per-frame work).
 * Visual only.
 */

/** Cloud puff prototype: low-poly blob stretched horizontally. */
function makePuffGeometry(): THREE.BufferGeometry {
  const puff = new THREE.IcosahedronGeometry(1, 0);
  puff.scale(1.35, 0.62, 1.0); // puffy: wider than tall, soft top
  return puff;
}

export interface CumulusField {
  group: THREE.Group;
  update(camera: THREE.Camera, elapsedSec: number): void;
  dispose(): void;
}

/** Deterministic hash in [0, 1) — same scheme as the rock scatter. */
function hash2(x: number, z: number): number {
  return (((Math.sin(x * 12.9898 + z * 78.233) * 43758.5453) % 1) + 1) % 1;
}

/**
 * Builds the cumulus field. Clouds ring the massif at 80–450 m above the
 * peak altitude (rising with distance) within [2400, 7200] metres of the
 * mountain center — clear of the playable slopes, like the target sky.
 */
export function addCumulusField(
  scene: THREE.Scene,
  peakY: number,
  centerX: number,
  centerZ: number,
): CumulusField {
  const group = new THREE.Group();
  group.name = 'cumulus-field';

  const CLUSTERS = 36;
  const MAX_PUFFS = 7;
  const INNER_R = 2400;
  const instances = new THREE.InstancedMesh(
    makePuffGeometry(),
    new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.96,
      metalness: 0,
      flatShading: true,
      // faint self-light keeps tops hot where fog flattens the sun term
      emissive: 0xdfe6f5,
      emissiveIntensity: 0.16,
    }),
    CLUSTERS * MAX_PUFFS,
  );
  instances.name = 'cumulus-puffs';
  instances.castShadow = false;
  instances.receiveShadow = false;
  instances.frustumCulled = false;

  const matrix = new THREE.Matrix4();
  const quaternion = new THREE.Quaternion();
  const euler = new THREE.Euler();
  const scale = new THREE.Vector3();
  const pos = new THREE.Vector3();
  let count = 0;

  for (let c = 0; c < CLUSTERS; c++) {
    // golden-angle ring scatter → even coverage, no grid feel
    const angle = c * 2.39996 + hash2(c * 3.1, 7.7) * 0.9;
    const radius = INNER_R + hash2(c * 7.3, 1.9) * 4800;
    const cx = centerX + Math.sin(angle) * radius;
    const cz = centerZ + Math.cos(angle) * radius;
    // all clouds above peak level; distant rings climb a little higher
    const altitude = peakY + 80 + hash2(c * 11.7, 4.2) * 340 + (radius - INNER_R) * 0.05;

    const puffCount = 3 + Math.floor(hash2(c * 5.4, 9.1) * (MAX_PUFFS - 2));
    const clusterYaw = hash2(c * 13.3, 2.8) * Math.PI;
    // 60–140 m puffs → cloud masses of 150–350 m that read from the slopes
    const clusterScale = 60 + hash2(c * 17.9, 6.5) * 80;

    for (let p = 0; p < puffCount; p++) {
      const px = hash2(c * 31.7 + p, 3.3) - 0.5;
      const pz = hash2(c * 41.3 + p, 8.8) - 0.5;
      const s = clusterScale * (0.55 + hash2(c * 23.1 + p, 5.5) * 0.6);
      // flat bottom: every puff's lowest point sits on the cluster base line
      pos.set(
        cx + (px * Math.cos(clusterYaw) + pz * Math.sin(clusterYaw)) * clusterScale * 2.2,
        altitude + s * 0.58,
        cz + (-px * Math.sin(clusterYaw) + pz * Math.cos(clusterYaw)) * clusterScale * 1.5,
      );
      euler.set(0, clusterYaw + hash2(c + p, 12.1) * Math.PI, 0);
      quaternion.setFromEuler(euler);
      scale.set(s, s * (0.8 + hash2(c * 9.7 + p, 1.1) * 0.4), s);
      matrix.compose(pos, quaternion, scale);
      instances.setMatrixAt(count++, matrix);
    }
  }
  instances.count = count;
  instances.instanceMatrix.needsUpdate = true;
  instances.matrixAutoUpdate = false;
  group.add(instances);

  // Sun-facing puffs already shade hot via their flat facets; the field is
  // static (deterministic placement, zero per-frame cost).

  scene.add(group);

  return {
    group,
    update(_camera: THREE.Camera, _elapsedSec: number): void {
      // static field — nothing to do per frame
    },
    dispose(): void {
      instances.geometry.dispose();
      (instances.material as THREE.Material).dispose();
      instances.dispose();
      group.removeFromParent();
    },
  };
}

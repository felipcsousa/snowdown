import * as THREE from 'three';
import type { MountainDefinition } from '../../simulation/mountain/MountainDefinition';

/**
 * Piste edge markers (dream-loop fidelity pass): the red poles with round
 * discs that line the groomed corridors in the reference imagery. Instanced
 * (two draws total), placed along centerline samples offset to the corridor
 * edges; bases are sunk 0.3 m so small terrain mismatch never floats them.
 * Visual only — no collision, no sim interaction.
 */

const SPACING_M = 24;
const MAX_INSTANCES = 1600;

export function buildPisteMarkers(definition: MountainDefinition): THREE.Group {
  const group = new THREE.Group();
  group.name = 'piste-markers';

  const poleGeo = new THREE.CylinderGeometry(0.05, 0.065, 2.4, 6);
  poleGeo.translate(0, 1.2, 0);
  const discGeo = new THREE.CircleGeometry(0.34, 16);
  const poleMat = new THREE.MeshStandardMaterial({
    color: 0xe04b28,
    roughness: 0.5,
    emissive: 0x300a03,
  });
  const discMat = new THREE.MeshStandardMaterial({
    color: 0xf0562e,
    roughness: 0.45,
    side: THREE.DoubleSide,
    emissive: 0x541104,
  });

  const poles = new THREE.InstancedMesh(poleGeo, poleMat, MAX_INSTANCES);
  const discs = new THREE.InstancedMesh(discGeo, discMat, MAX_INSTANCES);
  poles.castShadow = true;
  poles.frustumCulled = false;
  discs.frustumCulled = false;

  const matrix = new THREE.Matrix4();
  const quaternion = new THREE.Quaternion();
  const euler = new THREE.Euler();
  const position = new THREE.Vector3();
  const scale = new THREE.Vector3(1, 1, 1);
  let count = 0;

  outer: for (const piste of definition.pistes) {
    const line = piste.centerline;
    const offset = piste.width / 2 + 2.5;
    for (let i = 0; i < line.length - 1; i++) {
      const a = line[i]!;
      const b = line[i + 1]!;
      const length = Math.hypot(b.x - a.x, b.z - a.z);
      const steps = Math.max(1, Math.round(length / SPACING_M));
      for (let k = 0; k < steps; k++) {
        if (count >= MAX_INSTANCES) break outer;
        const t = (k + (i % 2) * 0.5) / steps;
        const x = a.x + (b.x - a.x) * t;
        const z = a.z + (b.z - a.z) * t;
        const y = a.y + (b.y - a.y) * t - 0.6; // pistes sit +0.6 m above terrain
        // alternate sides; skip the first samples near crowded summit areas
        const side = (count % 2 === 0 ? 1 : -1) * offset;
        // perpendicular to the segment in the XZ plane
        const dx = (b.x - a.x) / length;
        const dz = (b.z - a.z) / length;
        const px = x - dz * side;
        const pz = z + dx * side;
        position.set(px, y - 0.3, pz);
        euler.set(0, Math.atan2(dx, dz), 0);
        quaternion.setFromEuler(euler);
        matrix.compose(position, quaternion, scale);
        poles.setMatrixAt(count, matrix);
        // disc near the pole top, facing along the run (readable descending)
        position.set(px, y + 1.75, pz);
        euler.set(0, Math.atan2(dx, dz), 0);
        quaternion.setFromEuler(euler);
        matrix.compose(position, quaternion, scale);
        discs.setMatrixAt(count, matrix);
        count++;
      }
    }
  }

  if (count > 0) {
    poles.count = count;
    discs.count = count;
    poles.instanceMatrix.needsUpdate = true;
    discs.instanceMatrix.needsUpdate = true;
    group.add(poles, discs);
  } else {
    poleGeo.dispose();
    discGeo.dispose();
    poleMat.dispose();
    discMat.dispose();
  }

  return group;
}

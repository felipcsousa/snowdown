import * as THREE from 'three';
import type { MountainDefinition } from '../../simulation/mountain/MountainDefinition';
import { seatOnGround } from './placement';

/**
 * Piste edge markers (dream-loop fidelity pass): the red poles with round
 * discs that line the groomed corridors in the reference imagery. Instanced
 * (two draws total), placed along centerline samples offset to the corridor
 * edges. Every pole is re-seated onto the live terrain mesh at load time
 * (same contract as lift towers) — no more baked-height floaters; the baked
 * centerline height is only the fallback when the ray misses.
 * Visual only — no collision, no sim interaction.
 */

// r41 speed-feel: 9 m pairs (was 14) — at 60 km/h a marker pair rushes by
// every ~0.54 s, which is what actually sells the speedometer.
const SPACING_M = 9;
const MAX_INSTANCES = 5200;
/** Base sink below the sampled ground so grass-level gaps never show. */
const BASE_SINK_M = 0.15;

export function buildPisteMarkers(
  definition: MountainDefinition,
  groundY?: (x: number, z: number) => number,
): THREE.Group {
  const group = new THREE.Group();
  group.name = 'piste-markers';

  const poleGeo = new THREE.CylinderGeometry(0.055, 0.075, 2.5, 6);
  poleGeo.translate(0, 1.25, 0);
  // ~15% larger than the reference 0.44 m: the disc is the legible part at
  // 80 m+ descending (the pole is just a stick at that range).
  const discGeo = new THREE.CircleGeometry(0.5, 16);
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
  // P12.4: pole shadows are back — one instanced draw into the 4096² sun
  // map; the reference lines its runs with visible marker shadows.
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
        if (count >= MAX_INSTANCES - 1) break outer;
        const t = (k + (i % 2) * 0.5) / steps;
        const x = a.x + (b.x - a.x) * t;
        const z = a.z + (b.z - a.z) * t;
        // A PAIR per station — both corridor edges at once (r38: the target
        // lines the run with side markers, not a single dotted center line).
        // perpendicular to the segment in the XZ plane
        const dx = (b.x - a.x) / length;
        const dz = (b.z - a.z) / length;
        for (const side of [offset, -offset]) {
          const px = x - dz * side;
          const pz = z + dx * side;
          // re-seat on the live terrain; baked centerline height is fallback
          const base = seatOnGround(groundY, px, pz, a.y + (b.y - a.y) * t - 0.6, BASE_SINK_M);
          position.set(px, base, pz);
          euler.set(0, Math.atan2(dx, dz), 0);
          quaternion.setFromEuler(euler);
          matrix.compose(position, quaternion, scale);
          poles.setMatrixAt(count, matrix);
          // disc near the pole top, facing along the run (readable descending)
          position.set(px, base + 1.9, pz);
          euler.set(0, Math.atan2(dx, dz), 0);
          quaternion.setFromEuler(euler);
          matrix.compose(position, quaternion, scale);
          discs.setMatrixAt(count, matrix);
          count++;
        }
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

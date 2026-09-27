import * as THREE from 'three';
import type { Group as ThreeGroup } from 'three';
import {
  BASE_PAD,
  dreamCenterX,
  dreamGroomWeight,
  dreamHash,
} from '../../../simulation/mountain/dream/dreamMountain';

/**
 * Instantiates the Blender-authored dream asset library (r9 hybrid pipeline)
 * at the layout positions. P12.2: the terrain is the authored GLB, so Y
 * seating is injected by the bundle as a surface query (load-time raycast on
 * TERRAIN_GAME); the XZ layout and the groom filter keep using the frozen
 * lane geometry (identical centerlines).
 *
 * P11 (user call): the whole village sits on the FLAT BASE PAD — houses on
 * descent shoulders sank into the snow and rode uneven. The descent keeps
 * piste furniture only (fences, markers, pines, net).
 */

const VARIANTS = [
  'VILLAGE_A',
  'VILLAGE_B',
  'VILLAGE_C',
  'VILLAGE_D',
  'VILLAGE_E',
  'VILLAGE_F',
] as const;
const PINES = ['PINE_A', 'PINE_B', 'PINE_C'] as const;

export type DreamSurfaceY = (x: number, z: number) => number;

interface PinePlacement {
  x: number;
  y: number;
  z: number;
  yaw: number;
  scale: number;
}

/** Conifer shoulder clusters (deterministic, groom-filtered). */
function pinePlacements(surfaceY: DreamSurfaceY): PinePlacement[] {
  const placements: PinePlacement[] = [];
  // r40: doubled cluster counts (28-30 -> 56-60) — the reference slopes are
  // densely forested right up to the groom edge.
  const clusters: ReadonlyArray<readonly [number, number, number]> = [
    [-1, -700, 60],
    [1, -700, 60],
    [-1, -1400, 60],
    [1, -1400, 60],
    [-1, -2100, 60],
    [1, -2100, 60],
    [-1, -2800, 60],
    [1, -3500, 60],
    [1, -1250, 56],
  ];
  for (let c = 0; c < clusters.length; c++) {
    const [side, zCenter, clusterCount] = clusters[c]!;
    const centerOffset = 34 + dreamHash(c * 19.3, zCenter) * 46;
    for (let j = 0; j < clusterCount; j++) {
      const key = c * 100 + j;
      const z =
        zCenter +
        (dreamHash(key * 3.7, 7.3) +
          dreamHash(key * 5.1, 11.7) +
          dreamHash(key * 6.9, 17.2) -
          1.5) *
          115;
      const offset =
        centerOffset + (dreamHash(key * 1.3, 2.9) + dreamHash(key * 2.1, 4.7) - 1) * 20;
      const x = dreamCenterX(z) + side * offset;
      if (dreamGroomWeight(x, z) > 0.05) continue;
      placements.push({
        x,
        z,
        y: surfaceY(x, z),
        yaw: dreamHash(key, key * 2.2) * Math.PI * 2,
        scale: 0.75 + dreamHash(key * 9.4, 3.1) * 0.9,
      });
    }
  }
  return placements;
}

export function buildDreamDressing(library: ThreeGroup, surfaceY: DreamSurfaceY): ThreeGroup {
  const group = new THREE.Group();
  group.name = 'DREAM_DRESSING';
  const template = (name: string): THREE.Object3D => {
    const t = library.getObjectByName(name);
    if (!t) throw new Error(`dreamLibrary: template ${name} ausente do GLB`);
    return t;
  };
  /** Seat a template base 25 cm into the (flat) pad snow. */
  const seat = (part: THREE.Object3D, x: number, z: number): void => {
    part.position.set(x, surfaceY(x, z) - 0.25, z);
  };

  // --- base village: 48 houses in two rows flanking the finish run ----------
  for (let i = 0; i < 48; i++) {
    const row = i % 2;
    const slot = Math.floor(i / 2);
    const z = -4270 - slot * 16 + (dreamHash(i * 3.1, 7.7) - 0.5) * 8;
    const x = BASE_PAD.xCenter + (row === 0 ? -260 : 150) + (dreamHash(i * 1.7, 5.3) - 0.5) * 60;
    const variant =
      VARIANTS[Math.floor(dreamHash(i * 2.9, 11.1) * VARIANTS.length) % VARIANTS.length]!;
    const house = template(variant).clone();
    house.scale.setScalar(1.2 + dreamHash(i * 4.7, 13.3) * 0.25);
    house.rotation.y = Math.PI / 2 + (dreamHash(x, z) - 0.5) * 0.5;
    seat(house, x, z);
    group.add(house);
  }

  // --- east hamlet: twelve chalets behind the village rows -------------------
  for (let i = 1; i <= 12; i++) {
    const z = -4300 - i * 28;
    const x = BASE_PAD.xCenter + 210 + (dreamHash(i * 5.7, 2.2) - 0.5) * 50;
    const variant = i % 2 === 1 ? 'CHALET_A' : 'CHALET_B';
    const yaw = Math.PI / 2 + (dreamHash(x, z) - 0.5) * 0.2;
    for (const name of [variant, `${variant}_roof`]) {
      const part = template(name).clone();
      part.rotation.y = yaw;
      seat(part, x, z);
      part.name = `BLD_EAST_${i}_${name}`;
      group.add(part);
    }
  }

  // --- west hamlet: eight chalets up-pad, clear of the Zorros finish ---------
  for (let i = 0; i < 8; i++) {
    const z = -4400 - i * 30;
    const x = BASE_PAD.xCenter - 350 + (dreamHash(i * 1.7, 29.3) - 0.5) * 40;
    const variant = i % 2 === 0 ? 'CHALET_A' : 'CHALET_B';
    const yaw = Math.PI / 2 + (dreamHash(x, z) - 0.5) * 0.2;
    for (const name of [variant, `${variant}_roof`]) {
      const part = template(name).clone();
      part.rotation.y = yaw;
      seat(part, x, z);
      group.add(part);
    }
  }

  // --- south hamlet: six chalets below the finish line -----------------------
  // P12.2: rows end by z −4720 — the south moraine (base-basin wall) rises
  // south of that; the pad feather keeps these seats flat.
  for (let i = 0; i < 6; i++) {
    const z = -4590 - i * 26;
    const x = BASE_PAD.xCenter + 230 + (dreamHash(i * 4.3, 17.9) - 0.5) * 60;
    const variant = i % 2 === 0 ? 'CHALET_A' : 'CHALET_B';
    const yaw = Math.PI / 2 + (dreamHash(x, z) - 0.5) * 0.2;
    for (const name of [variant, `${variant}_roof`]) {
      const part = template(name).clone();
      part.rotation.y = yaw;
      seat(part, x, z);
      part.name = `BLD_SOUTH_${i + 1}_${name}`;
      group.add(part);
    }
  }

  // --- summit landmark ------------------------------------------------------
  const summit = template('SUMMIT_STATION').clone();
  summit.position.set(0, surfaceY(0, 25) + 0.5, 25);
  group.add(summit);

  // Anchor lodge: the quarter's biggest building, west row mid-point facing
  // the finish run.
  const anchor = template('VILLAGE_A').clone();
  const az = -4430;
  const ax = BASE_PAD.xCenter - 130;
  anchor.scale.setScalar(1.5);
  anchor.rotation.y = Math.PI / 2;
  anchor.position.set(ax, surfaceY(ax, az) - 0.4, az);
  group.add(anchor);
  const anchorRoof = template('VILLAGE_A_roof').clone();
  anchorRoof.scale.setScalar(1.5);
  anchorRoof.rotation.y = Math.PI / 4 + Math.PI / 2;
  anchorRoof.position.set(ax, surfaceY(ax, az) - 0.4, az);
  group.add(anchorRoof);
  const caps = template('SUMMIT_CAPS').clone();
  caps.position.copy(summit.position);
  group.add(caps);

  // --- base terminal (was the shoulder station): the SUMMIT EXPRESS bottom
  // station building, placed beside its boarding zone on the flat pad.
  const tx = BASE_PAD.xCenter - 225;
  const tz = -4475;
  for (const name of ['SUMMIT_STATION', 'SUMMIT_CAPS']) {
    const part = template(name).clone();
    part.position.set(tx, surfaceY(tx, tz) + 0.2, tz);
    part.scale.setScalar(1.15);
    part.rotation.y = Math.PI / 2;
    group.add(part);
  }

  // --- conifer clusters (library pines via InstancedMesh) -------------------
  const placements = pinePlacements(surfaceY);
  const perVariant = PINES.map(() => [] as PinePlacement[]);
  placements.forEach((pl, i) => perVariant[i % PINES.length]!.push(pl));
  PINES.forEach((name, v) => {
    const tmpl = template(name) as THREE.Mesh;
    const list = perVariant[v]!;
    if (!list.length) return;
    const inst = new THREE.InstancedMesh(tmpl.geometry, tmpl.material, list.length);
    inst.name = `DRESS_PINE_${v}`;
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const e = new THREE.Euler();
    const sc = new THREE.Vector3();
    const pos = new THREE.Vector3();
    list.forEach((pl, k) => {
      e.set(0, pl.yaw, 0);
      q.setFromEuler(e);
      sc.setScalar(pl.scale);
      inst.setMatrixAt(k, m.compose(pos.set(pl.x, pl.y, pl.z), q, sc));
    });
    inst.instanceMatrix.needsUpdate = true;
    inst.castShadow = true;
    group.add(inst);
  });
  return group;
}

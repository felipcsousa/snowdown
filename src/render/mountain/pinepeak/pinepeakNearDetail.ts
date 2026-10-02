import { applyAssetSurface } from './assetSurfaces';
import { foliageMaterialContact } from './pinepeakFoliageMaterial';
import type { FoliageTouch } from './pinepeakFoliageContact';
import type { ObstacleColliderBuilder } from './pinepeakColliders';
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { PisteProfile } from '../../../simulation/mountain/pinepeak/pinepeakTerrain';
import { hash01 } from '../../../simulation/mountain/pinepeak/noise';

/**
 * Near-field detail along the piste edges — what the chase camera sees
 * rushing past at speed: young pines, wind-blown snow mounds and rocks half
 * buried under snow caps. Scattered just outside the groomed corridor
 * (deterministic hash), grouped per piste so frustum culling drops whole
 * runs. Placement is shared by solid rocks/trunks and soft foliage contact.
 */

const STEP_M = 5;
/** Band outside the groomed edge where props live (m). */
const BAND_NEAR_M = 2.5;
const BAND_FAR_M = 16;

const SNOW = new THREE.Color(0xf4f7fc);
const SNOW_SHADE = new THREE.Color(0xdde6f2);
const NEEDLE = new THREE.Color(0x2a5e43);
const NEEDLE_DARK = new THREE.Color(0x1f4a35);
const BARK = new THREE.Color(0x5b3f2c);
const ROCK = new THREE.Color(0x6f737e);

function painted(
  geo: THREE.BufferGeometry,
  color: (y: number, i: number) => THREE.Color,
): THREE.BufferGeometry {
  const g = geo.index ? geo.toNonIndexed() : geo;
  if (g !== geo) geo.dispose();
  g.deleteAttribute('uv');
  const pos = g.attributes.position!;
  const col = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i += 3) {
    // flat per-face colour (the facet reads crisp)
    const y = (pos.getY(i) + pos.getY(i + 1) + pos.getY(i + 2)) / 3;
    const c = color(y, i / 3);
    for (let k = 0; k < 3; k++) {
      col[(i + k) * 3] = c.r;
      col[(i + k) * 3 + 1] = c.g;
      col[(i + k) * 3 + 2] = c.b;
    }
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return g;
}

/** ~2.2 m sapling: two jagged tiers + snowy tip (≈ 40 tris). */
function saplingGeometry(): THREE.BufferGeometry {
  const trunk = painted(
    new THREE.CylinderGeometry(0.06, 0.09, 0.5, 5).translate(0, 0.25, 0),
    () => BARK,
  );
  const low = painted(
    new THREE.ConeGeometry(0.75, 1.3, 7, 1, true).translate(0, 0.35 + 0.65, 0),
    (y, i) => (y > 1.25 && i % 3 === 0 ? SNOW : i % 2 ? NEEDLE : NEEDLE_DARK),
  );
  const top = painted(
    new THREE.ConeGeometry(0.48, 1.1, 6, 1, true).rotateY(0.4).translate(0, 1.1 + 0.55, 0),
    (y) => (y > 1.95 ? SNOW : NEEDLE),
  );
  const merged = mergeGeometries([trunk, low, top])!;
  for (const g of [trunk, low, top]) g.dispose();
  merged.computeVertexNormals();
  return merged;
}

/** Wind-blown snow mound: squashed, lumpy icosahedron (≈ 20 tris). */
function moundGeometry(): THREE.BufferGeometry {
  const g = new THREE.IcosahedronGeometry(1, 0);
  const pos = g.attributes.position!;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const z = pos.getZ(i);
    const y = pos.getY(i);
    const bump = 0.85 + 0.3 * hash01(Math.round(x * 10), Math.round(z * 10), 41);
    pos.setXYZ(i, x * 1.4 * bump, Math.max(-0.2, y) * 0.45, z * bump);
  }
  const out = painted(g, (_, i) => (i % 3 === 0 ? SNOW_SHADE : SNOW));
  out.computeVertexNormals();
  return out;
}

/** Rock half-buried in snow: dark body + snow cap on its upper faces. */
function rockGeometry(): THREE.BufferGeometry {
  const g = new THREE.DodecahedronGeometry(0.6, 0);
  const pos = g.attributes.position!;
  for (let i = 0; i < pos.count; i++) {
    const j = 0.8 + 0.4 * hash01(i, 3, 43);
    pos.setXYZ(i, pos.getX(i) * j * 1.3, pos.getY(i) * j * 0.75, pos.getZ(i) * j);
  }
  const out = painted(g, (y) => (y > 0.18 ? SNOW : ROCK));
  out.computeVertexNormals();
  return out;
}

export interface NearDetailProp {
  kind: 0 | 1 | 2;
  x: number;
  y: number;
  z: number;
  yaw: number;
  scale: number;
}

export interface NearDetailVisuals {
  group: THREE.Group;
  touch(events: readonly FoliageTouch[]): void;
  update(time: number): void;
  dispose(): void;
}

export function placeNearDetail(
  profiles: readonly PisteProfile[],
  groundY: (x: number, z: number) => number,
  keepClear: (x: number, z: number) => boolean,
): NearDetailProp[][] {
  const groups: NearDetailProp[][] = [];
  profiles.forEach((profile, pi) => {
    const props: NearDetailProp[] = [];
    const S = profile.samples;
    let next = 30;
    for (let i = 1; i < S.length - 1; i++) {
      const p = S[i]!;
      if (p.s < next || p.s > S[S.length - 1]!.s - 30) continue;
      next = p.s + STEP_M;
      const a = S[i - 1]!;
      const b = S[i + 1]!;
      const len = Math.hypot(b.x - a.x, b.z - a.z) || 1;
      const nx = -(b.z - a.z) / len;
      const nz = (b.x - a.x) / len;
      for (const side of [-1, 1]) {
        const h = hash01(Math.round(p.s), pi * 7 + (side + 1), 47);
        if (h > 0.62) continue; // gaps keep the edge natural
        const off =
          profile.halfWidth +
          BAND_NEAR_M +
          hash01(Math.round(p.s), side + 5, 53) * (BAND_FAR_M - BAND_NEAR_M);
        const along = (hash01(Math.round(p.s), side + 9, 59) - 0.5) * STEP_M;
        const x = p.x + nx * off * side + ((b.x - a.x) / len) * along;
        const z = p.z + nz * off * side + ((b.z - a.z) / len) * along;
        if (keepClear(x, z)) continue;
        const pick = hash01(Math.round(p.s), side + 13, 61);
        const kind: NearDetailProp['kind'] = pick < 0.5 ? 0 : pick < 0.8 ? 1 : 2;
        const scale =
          kind === 0
            ? 0.6 + hash01(Math.round(p.s), side, 67) * 0.9
            : 0.5 + hash01(Math.round(p.s), side, 71) * 0.9;
        props.push({
          kind,
          x,
          y: groundY(x, z) - (kind === 2 ? 0.25 * scale : kind === 1 ? 0.1 : 0.05),
          z,
          yaw: hash01(Math.round(p.s), side, 73) * Math.PI * 2,
          scale,
        });
      }
    }
    groups.push(props);
  });
  return groups;
}

/** Snow mounds stay soft; only sapling trunks and rock bodies are solid. */
export function addNearDetailColliders(
  builder: ObstacleColliderBuilder,
  placements: readonly (readonly NearDetailProp[])[],
): void {
  for (const props of placements) {
    for (const p of props) {
      switch (p.kind) {
        case 0:
          builder.addPrism(p.x, p.y, p.z, 0.09 * p.scale, 0.5 * p.scale, 5);
          break;
        case 2:
          builder.addBox(
            p.x,
            p.y - 0.25 * p.scale,
            p.z,
            1.1 * p.scale,
            0.7 * p.scale,
            0.9 * p.scale,
            p.yaw,
          );
          break;
      }
    }
  }
}

export function buildNearDetail(
  placements: readonly (readonly NearDetailProp[])[],
  /** The library's young conifer (kept by the library); else the procedural one. */
  sapling?: THREE.BufferGeometry,
): NearDetailVisuals {
  const group = new THREE.Group();
  group.name = 'pinepeak-near-detail';
  const owned = [...(sapling ? [] : [saplingGeometry()]), moundGeometry(), rockGeometry()];
  const geos = sapling ? [sapling, ...owned] : owned;
  const material = new THREE.MeshStandardMaterial({
    vertexColors: true,
    flatShading: true,
    roughness: 0.9,
  });
  const foliage = foliageMaterialContact(material);
  applyAssetSurface(material, 'pine', 2);
  const meshes: THREE.InstancedMesh[] = [];

  placements.forEach((props) => {
    for (const kind of [0, 1, 2] as const) {
      const list = props.filter((q) => q.kind === kind);
      if (list.length === 0) continue;
      const mesh = new THREE.InstancedMesh(geos[kind]!, material, list.length);
      const m = new THREE.Matrix4();
      const q = new THREE.Quaternion();
      const e = new THREE.Euler();
      const sc = new THREE.Vector3();
      const pos = new THREE.Vector3();
      list.forEach((prop, i) => {
        e.set(0, prop.yaw, 0);
        q.setFromEuler(e);
        sc.setScalar(prop.scale);
        pos.set(prop.x, prop.y, prop.z);
        m.compose(pos, q, sc);
        mesh.setMatrixAt(i, m);
      });
      mesh.castShadow = kind !== 1;
      mesh.receiveShadow = true;
      mesh.computeBoundingSphere();
      group.add(mesh);
      meshes.push(mesh);
    }
  });

  return {
    group,
    touch: (events) => foliage.touch(events),
    update: (time) => foliage.update(time),
    dispose() {
      for (const g of owned) g.dispose();
      material.dispose();
      for (const m of meshes) m.dispose();
      group.removeFromParent();
    },
  };
}

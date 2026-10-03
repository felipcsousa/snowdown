import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { hash01 } from '../../../simulation/mountain/pinepeak/noise';
import {
  ANCHORS,
  LIFTS,
  STATION_PAD_BOUNDS,
  VILLAGE,
  liftLoadingPlan,
  liftStationFrame,
  padSignedDistance,
  worldToStation,
  type XZ,
} from '../../../simulation/mountain/pinepeak/pinepeakLayout';
import type { PinePeakTerrain } from '../../../simulation/mountain/pinepeak/pinepeakTerrain';
import type { LiftDefinition } from '../../../simulation/mountain/MountainDefinition';
import { segmentDistance } from '../../../simulation/mountain/PisteTrackingSystem';
import type { TreeInstance } from './pinepeakForest';
import { basePoint, liftEndpoints } from './pinepeakNodes';

/**
 * Arrival-area ENCLOSURE (P22): the village plaza and each lift base sit on
 * big flat pads, and the forest starts far beyond them, so an arrival reads as
 * an empty field. This ring of pine clusters and low snow berms closes each
 * area in (a few metres of cover behind the buildings and behind the queue),
 * WITHOUT touching a piste, a lift line, a station pad or a node: every
 * candidate is rejected against all of them, so gameplay is unchanged.
 */

export interface Berm {
  x: number;
  z: number;
  /** Half-length along its own axis, half-width, height (m). */
  a: number;
  b: number;
  h: number;
  yaw: number;
}

interface Cluster {
  x: number;
  z: number;
  seed: number;
}

/** Clear metres beside a groomed piste edge, a lift line and a station pad. */
const PISTE_MARGIN_M = 16;
const LIFT_MARGIN_M = 18;
const PAD_MARGIN_M = 9;
/** Nothing rises within this radius of a base loading point (the queue node). */
const BASE_NODE_M = 30;

/** Candidate centres: rings around the village and around each lift base. */
function candidates(): { clusters: Cluster[]; berms: Berm[] } {
  const clusters: Cluster[] = [];
  const berms: Berm[] = [];
  let seed = 100;
  // Village: two staggered pine rows behind the chalets (south arc) and a row
  // of berms tight against the outermost chalets.
  for (const [radius, step, offset] of [
    [126, 8, 0],
    [141, 8, 4],
    [156, 9, 2],
  ] as const) {
    for (let deg = 176 + offset; deg <= 364; deg += step) {
      const a = (deg * Math.PI) / 180;
      const r = radius + (hash01(seed++, 3, 5) - 0.5) * 6;
      clusters.push({ x: VILLAGE.x + Math.cos(a) * r, z: VILLAGE.z + Math.sin(a) * r, seed });
    }
  }
  for (let deg = 176; deg <= 364; deg += 7) {
    const a = (deg * Math.PI) / 180;
    const r = 121 + (hash01(seed++, 7, 5) - 0.5) * 4;
    berms.push({
      x: VILLAGE.x + Math.cos(a) * r,
      z: VILLAGE.z + Math.sin(a) * r,
      a: 4.2 + hash01(seed, 1, 3) * 2.4,
      b: 1.8 + hash01(seed, 2, 3) * 0.9,
      h: 0.9 + hash01(seed, 3, 3) * 0.8,
      yaw: a + Math.PI / 2 + (hash01(seed, 4, 3) - 0.5) * 0.4,
    });
  }
  // Lift bases: pines behind the queue side and up the flanks, berms along it.
  for (const lift of LIFTS) {
    // The base apron frame (`along` toward the line, `out` to the queue side)
    // is pinepeakNodes' basePoint — the same one the café and the queue use.
    const at = (along: number, out: number): XZ => basePoint(lift.id, along, out);
    for (let ring = 0; ring < 2; ring++) {
      for (let deg = 0; deg < 360; deg += 20) {
        const a = (deg * Math.PI) / 180;
        const r = 40 + ring * 13 + (hash01(seed++, 9, 5) - 0.5) * 6;
        const along = Math.cos(a) * r;
        const out = Math.sin(a) * r;
        // The approach lane (from the plaza / the run-out, past the queue up to
        // the station) stays open: trees only close in the flanks.
        if (along < 14 && Math.abs(out) < 26) continue;
        clusters.push({ ...at(along, out), seed });
      }
    }
    for (let deg = 0; deg < 360; deg += 24) {
      const a = (deg * Math.PI) / 180;
      const bAlong = Math.cos(a) * 34;
      const bOut = Math.sin(a) * 34;
      if (bAlong < 14 && Math.abs(bOut) < 26) continue;
      const p = at(bAlong, bOut);
      berms.push({
        ...p,
        a: 3.6 + hash01(seed++, 1, 3) * 2,
        b: 1.6 + hash01(seed, 2, 3) * 0.8,
        h: 0.8 + hash01(seed, 3, 3) * 0.7,
        yaw: a + Math.PI / 2,
      });
    }
  }
  return { clusters, berms };
}

/**
 * Pine clusters and berms that fit: clear of every piste, lift line, station
 * pad, building, prop and the flat plaza's own nodes.
 */
export function placeEnclosure(
  terrain: PinePeakTerrain,
  lifts: readonly LiftDefinition[],
  keepOut: ReadonlyArray<{ x: number; z: number; radius: number }>,
  buildings: ReadonlyArray<{ x: number; z: number; width: number; depth: number }>,
): { trees: TreeInstance[]; berms: Berm[] } {
  const liftSegs = lifts.map((l) => {
    const { a, b } = liftEndpoints(l);
    return [a.x, a.z, b.x, b.z] as const;
  });
  const bases = LIFTS.map((l) => liftLoadingPlan(l).load);
  const anchors = ANCHORS.filter((a) => a.id !== 'village');

  const fits = (x: number, z: number, pad: number): boolean => {
    for (const profile of terrain.pisteProfiles) {
      for (const s of profile.samples) {
        if (Math.hypot(s.x - x, s.z - z) < profile.halfWidth + PISTE_MARGIN_M + pad) return false;
      }
    }
    if (
      liftSegs.some(
        ([ax, az, bx, bz]) => segmentDistance(x, z, ax, az, bx, bz) < LIFT_MARGIN_M + pad,
      )
    )
      return false;
    for (const lift of LIFTS) {
      for (const isTop of [false, true]) {
        const local = worldToStation(liftStationFrame(lift, isTop), x, z);
        const bounds = STATION_PAD_BOUNDS[isTop ? 'top' : 'base'];
        if (padSignedDistance(bounds, local.x, local.y) < PAD_MARGIN_M + pad) return false;
      }
    }
    if (bases.some((b) => Math.hypot(b.x - x, b.z - z) < BASE_NODE_M + pad)) return false;
    if (anchors.some((a) => Math.hypot(a.x - x, a.z - z) < 24 + pad)) return false;
    if (keepOut.some((o) => Math.hypot(x - o.x, z - o.z) < o.radius + pad)) return false;
    for (const b of buildings) {
      if (Math.hypot(b.x - x, b.z - z) < Math.hypot(b.width, b.depth) / 2 + 4 + pad) return false;
    }
    return true;
  };

  const { clusters, berms } = candidates();
  const trees: TreeInstance[] = [];
  for (const c of clusters) {
    const n = 3 + Math.floor(hash01(c.seed, 1, 17) * 3);
    for (let i = 0; i < n; i++) {
      const a = hash01(c.seed, i, 19) * Math.PI * 2;
      const r = Math.sqrt(hash01(c.seed, i, 23)) * 5;
      const x = c.x + Math.cos(a) * r;
      const z = c.z + Math.sin(a) * r;
      if (!fits(x, z, 1)) continue;
      // Not so tight that two trunks share a spot.
      if (trees.some((t) => Math.hypot(t.x - x, t.z - z) < 2.6)) continue;
      trees.push({
        x,
        y: terrain.heightAt(x, z) - 0.25,
        z,
        scale: 0.95 + hash01(c.seed, i, 29) * 0.6,
      });
    }
  }
  return { trees, berms: berms.filter((b) => fits(b.x, b.z, Math.max(b.a, 4))) };
}

/**
 * Metres of free space around (x, z) from the three things gameplay owns: the
 * nearest groomed piste edge, a lift line and a station pad. Negative = on one.
 */
export function gameplayGap(
  terrain: PinePeakTerrain,
  lifts: readonly LiftDefinition[],
  x: number,
  z: number,
): number {
  let gap = Infinity;
  for (const profile of terrain.pisteProfiles) {
    for (const s of profile.samples) {
      gap = Math.min(gap, Math.hypot(s.x - x, s.z - z) - profile.halfWidth);
    }
  }
  for (const l of lifts) {
    const { a, b } = liftEndpoints(l);
    gap = Math.min(gap, segmentDistance(x, z, a.x, a.z, b.x, b.z));
  }
  for (const lift of LIFTS) {
    for (const isTop of [false, true]) {
      const local = worldToStation(liftStationFrame(lift, isTop), x, z);
      gap = Math.min(
        gap,
        padSignedDistance(STATION_PAD_BOUNDS[isTop ? 'top' : 'base'], local.x, local.y),
      );
    }
  }
  return gap;
}

export interface BermVisuals {
  group: THREE.Group;
  dispose(): void;
}

/** One merged, flat-shaded mesh of low snow mounds (a single draw call). */
export function buildBerms(
  berms: readonly Berm[],
  groundY: (x: number, z: number) => number,
): BermVisuals {
  const group = new THREE.Group();
  group.name = 'pinepeak-berms';
  if (berms.length === 0) return { group, dispose: () => group.removeFromParent() };
  const snow = new THREE.Color(0xeef4fa);
  const shade = new THREE.Color(0xc9d8e8);
  const pieces = berms.map((b) => {
    const g = new THREE.IcosahedronGeometry(1, 1);
    g.deleteAttribute('uv');
    const pos = g.getAttribute('position');
    const col = new Float32Array(pos.count * 3);
    for (let i = 0; i < pos.count; i++) {
      // Lower half sinks into the snow; the crest is brightest.
      const t = THREE.MathUtils.clamp(pos.getY(i) * 0.5 + 0.5, 0, 1);
      const c = shade.clone().lerp(snow, t);
      col.set([c.r, c.g, c.b], i * 3);
    }
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    const y = Math.min(
      groundY(b.x, b.z),
      groundY(b.x + Math.cos(b.yaw) * b.a, b.z - Math.sin(b.yaw) * b.a),
      groundY(b.x - Math.cos(b.yaw) * b.a, b.z + Math.sin(b.yaw) * b.a),
    );
    return g.applyMatrix4(
      new THREE.Matrix4().compose(
        new THREE.Vector3(b.x, y - b.h * 0.15, b.z),
        new THREE.Quaternion().setFromEuler(new THREE.Euler(0, b.yaw, 0)),
        new THREE.Vector3(b.a, b.h, b.b),
      ),
    );
  });
  const merged = mergeGeometries(pieces)!;
  for (const p of pieces) p.dispose();
  const material = new THREE.MeshStandardMaterial({
    vertexColors: true,
    flatShading: true,
    roughness: 0.9,
  });
  const mesh = new THREE.Mesh(merged, material);
  mesh.name = 'berms';
  mesh.receiveShadow = true;
  mesh.castShadow = true;
  group.add(mesh);
  return {
    group,
    dispose() {
      merged.dispose();
      material.dispose();
      group.removeFromParent();
    },
  };
}

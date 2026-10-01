import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { hash01 } from '../../../simulation/mountain/pinepeak/noise';
import {
  LIFTS,
  VILLAGE,
  liftLoadingPlan,
  type XZ,
} from '../../../simulation/mountain/pinepeak/pinepeakLayout';
import type { PinePeakTerrain } from '../../../simulation/mountain/pinepeak/pinepeakTerrain';
import type { LiftDefinition } from '../../../simulation/mountain/MountainDefinition';
import { gameplayGap } from './pinepeakEnclosure';
import {
  VILLAGE_CAFE_EAST,
  VILLAGE_CAFE_WEST,
  VILLAGE_FIRE,
  baseCafeCentre,
} from './pinepeakNodes';

/**
 * BEACONS (P22): a landmark per arrival area that reads from the summit, 1.5 km
 * away, where a chalet is a speck: a line of flag masts with big saturated
 * flags on the village plaza and a small flag cluster at each lift base. The
 * wind always blows toward +X, so every flag streams the same way (a coherent
 * breeze). Poles and flags of ALL beacons are merged into two meshes; the flag
 * ripple runs in the vertex shader (one time uniform, no CPU per flag).
 */

export interface BeaconMast {
  x: number;
  z: number;
  /** Pole height above the ground (m). */
  height: number;
  /** Flag (width, height) in m, and the colours from the top down. */
  flag: readonly [number, number];
  colors: readonly number[];
  /** Zone the mast belongs to (for the report / tests). */
  zone: string;
}

/** Collider footprint of a mast's pole (m). */
export const MAST_BOX = { width: 0.5, depth: 0.5 } as const;

const PLAZA_COLORS = [0xe63b2e, 0xffc81f, 0x1f78d6, 0x22a35a];
const BASE_COLORS: Record<string, readonly number[]> = {
  'summit-express': [0xe63b2e, 0xffffff, 0xe63b2e],
  'pine-lift': [0x22a35a, 0xffffff, 0x22a35a],
  'ridge-lift': [0x1f78d6, 0xffc81f, 0x1f78d6],
};

/** Clear metres a mast keeps from a piste edge, a lift line and a station pad. */
const MIN_GAP_M = 8;

interface Placer {
  keepOut: ReadonlyArray<{ x: number; z: number; radius: number }>;
  terrain: PinePeakTerrain;
  lifts: readonly LiftDefinition[];
  placed: XZ[];
}

function free(p: Placer, x: number, z: number, avoid: readonly XZ[], node: number): boolean {
  if (gameplayGap(p.terrain, p.lifts, x, z) < MIN_GAP_M) return false;
  if (p.keepOut.some((o) => Math.hypot(x - o.x, z - o.z) < o.radius + 1.5)) return false;
  if (p.placed.some((q) => Math.hypot(x - q.x, z - q.z) < 7)) return false;
  return !avoid.some((n) => Math.hypot(x - n.x, z - n.z) < node);
}

/**
 * Deterministic mast spots: for each arrival area the free candidate closest
 * to its preferred spot (a search, so it survives any layout tweak).
 */
export function placeBeacons(
  terrain: PinePeakTerrain,
  lifts: readonly LiftDefinition[],
  keepOut: ReadonlyArray<{ x: number; z: number; radius: number }>,
): BeaconMast[] {
  const placer: Placer = { keepOut, terrain, lifts, placed: [] };
  const masts: BeaconMast[] = [];
  const take = (
    zone: string,
    want: XZ,
    cands: readonly XZ[],
    avoid: readonly XZ[],
    node: number,
    rest: Omit<BeaconMast, 'x' | 'z' | 'zone'>,
  ): boolean => {
    const sorted = [...cands].sort(
      (a, b) => Math.hypot(a.x - want.x, a.z - want.z) - Math.hypot(b.x - want.x, b.z - want.z),
    );
    const spot = sorted.find((c) => free(placer, c.x, c.z, avoid, node));
    if (!spot) return false;
    placer.placed.push(spot);
    masts.push({ ...spot, zone, ...rest });
    return true;
  };

  // Village: a LINE of one-flag masts across the plaza (one 30 m mast with
  // five stacked flags read as a floating tower of blocks up close), as far
  // up-slope (north, toward the summit) as the pistes' run-outs allow, off
  // the fire and the two terraces.
  const plaza: XZ[] = [];
  for (let dz = -30; dz <= 60; dz += 3) {
    for (let dx = -60; dx <= 60; dx += 3) plaza.push({ x: VILLAGE.x + dx, z: VILLAGE.z + dz });
  }
  PLAZA_COLORS.forEach((color, i) => {
    const dx = (i - (PLAZA_COLORS.length - 1) / 2) * 18;
    take(
      'village',
      { x: VILLAGE.x + dx, z: VILLAGE.z + 18 },
      plaza,
      [VILLAGE_FIRE, VILLAGE_CAFE_EAST, VILLAGE_CAFE_WEST],
      13,
      { height: 16, flag: [4.2, 2.6], colors: [color] },
    );
  });

  // The anchor: ONE 30 m mast with a single big flag just behind the line —
  // the landmark that still reads at 1.9 km (QA round 2: the 16 m line reads
  // 6.6-7.2 px from the summit, a 30 m mast ~12.9). One flag, not a stack:
  // the old "tower of blocks" was five flags piled up, not the 30 m height.
  take(
    'village-anchor',
    { x: VILLAGE.x, z: VILLAGE.z + 24 },
    plaza,
    [VILLAGE_FIRE, VILLAGE_CAFE_EAST, VILLAGE_CAFE_WEST],
    13,
    { height: 30, flag: [5.5, 3.3], colors: [PLAZA_COLORS[0]!] },
  );

  // The arrival avenue: past the finish arch the run-out was a hundred metres
  // of blank snow before the square. Two lines of 9 m masts in the plaza's
  // colours open from the arch toward the village and carry the eye (and the
  // rider) in. Each mast takes the free spot nearest its place in the line,
  // so the lines bend around the run-outs and the way to the Summit Express.
  const archZ = VILLAGE.z + VILLAGE.radius * 0.72;
  for (let k = 0; k < 6; k++) {
    for (const side of [-1, 1]) {
      // East of the arch riders peel off to the Summit Express: that line
      // only begins once they are through.
      if (side > 0 && k < 3) continue;
      const want = { x: VILLAGE.x + side * (17 + k * 3.2), z: archZ - 18 - k * 15 };
      const cands: XZ[] = [];
      for (let dz = -6; dz <= 6; dz += 2) {
        for (let dx = 0; dx <= 12; dx += 2) cands.push({ x: want.x + side * dx, z: want.z + dz });
      }
      take('avenue', want, cands, [VILLAGE_FIRE, VILLAGE_CAFE_EAST, VILLAGE_CAFE_WEST], 13, {
        height: 9,
        flag: [2.2, 1.3],
        colors: [PLAZA_COLORS[(k + (side > 0 ? 2 : 0)) % PLAZA_COLORS.length]!],
      });
    }
  }

  // Lift bases: two 12 m masts near the queue's far side, off the terrace.
  for (const lift of LIFTS) {
    const plan = liftLoadingPlan(lift);
    const at = (along: number, out: number): XZ => ({
      x: plan.load.x + plan.along.x * along + plan.out.x * out,
      z: plan.load.z + plan.along.z * along + plan.out.z * out,
    });
    const cands: XZ[] = [];
    for (let along = -40; along <= 24; along += 3) {
      for (let out = 9; out <= 40; out += 3) cands.push(at(along, out));
    }
    const colors = BASE_COLORS[lift.id] ?? PLAZA_COLORS;
    for (const want of [at(-14, 13), at(6, 13)]) {
      take(lift.id, want, cands, [baseCafeCentre(lift.id)], 11, {
        height: 12,
        flag: [2.6, 1.6],
        colors,
      });
    }
  }
  return masts;
}

const POLE = new THREE.Color(0x4a4f58);
const KNOB = new THREE.Color(0xffc81f);

function paint(
  geo: THREE.BufferGeometry,
  color: THREE.Color,
  keepUv = false,
): THREE.BufferGeometry {
  // mergeGeometries() refuses a mix of indexed and non-indexed inputs (the
  // indexed cylinder pole next to the non-indexed icosahedron knob): flatten
  // everything to non-indexed, as colored() does in pinepeakVillage.ts.
  const g = geo.index ? geo.toNonIndexed() : geo;
  if (g !== geo) geo.dispose();
  const n = g.getAttribute('position').count;
  const arr = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) arr.set([color.r, color.g, color.b], i * 3);
  g.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  if (!keepUv) g.deleteAttribute('uv');
  return g;
}

export interface BeaconVisuals {
  group: THREE.Group;
  update(): void;
  dispose(): void;
}

const FLAG_SEGMENTS = 24;

export function buildBeacons(
  masts: readonly BeaconMast[],
  groundY: (x: number, z: number) => number,
): BeaconVisuals {
  const group = new THREE.Group();
  group.name = 'pinepeak-beacons';
  const poles: THREE.BufferGeometry[] = [];
  const flags: THREE.BufferGeometry[] = [];
  masts.forEach((m, mi) => {
    const y0 = groundY(m.x, m.z) - 0.3;
    const pole = new THREE.CylinderGeometry(0.11, 0.2, m.height + 0.3, 12);
    pole.translate(m.x, y0 + (m.height + 0.3) / 2, m.z);
    poles.push(paint(pole, POLE));
    const knob = new THREE.IcosahedronGeometry(0.24, 1);
    knob.translate(m.x, y0 + m.height + 0.4, m.z);
    poles.push(paint(knob, KNOB));
    const [w, h] = m.flag;
    m.colors.forEach((hex, i) => {
      // Flags hang from the top down, each on its own slice of the pole.
      const top = y0 + m.height - 0.6 - i * (h + 0.35);
      const g = new THREE.PlaneGeometry(w, h, FLAG_SEGMENTS, 12);
      g.translate(w / 2 + 0.12, top - h / 2, 0);
      const pos = g.getAttribute('position');
      const wave = new Float32Array(pos.count);
      for (let v = 0; v < pos.count; v++) {
        wave[v] = THREE.MathUtils.clamp((pos.getX(v) - 0.12) / w, 0, 1);
      }
      g.setAttribute('aWave', new THREE.BufferAttribute(wave, 1));
      const phase = new Float32Array(pos.count).fill(hash01(mi, i, 401) * 6.28);
      g.setAttribute('aPhase', new THREE.BufferAttribute(phase, 1));
      g.translate(m.x, 0, m.z);
      flags.push(paint(g, new THREE.Color(hex), true));
    });
  });

  const poleGeo = poles.length > 0 ? mergeGeometries(poles) : null;
  const flagGeo = flags.length > 0 ? mergeGeometries(flags) : null;
  for (const g of [...poles, ...flags]) g.dispose();
  const disposables: Array<{ dispose(): void }> = [];
  const time = { value: 0 };
  if (poleGeo) {
    const mat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.5,
      metalness: 0.3,
      flatShading: true,
    });
    const mesh = new THREE.Mesh(poleGeo, mat);
    mesh.name = 'beacon-poles';
    mesh.castShadow = true;
    group.add(mesh);
    disposables.push(poleGeo, mat);
  }
  if (flagGeo) {
    const mat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.9,
      side: THREE.DoubleSide,
      flatShading: true,
    });
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.uTime = time;
      shader.vertexShader = shader.vertexShader
        .replace(
          'void main() {',
          'attribute float aWave;\nattribute float aPhase;\nvarying vec2 vClothUv;\nuniform float uTime;\nvoid main() {',
        )
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
          {
            vClothUv = uv;
            // Pinned at the pole (aWave 0), rippling harder toward the tip.
            float ph = uTime * 2.1 - aWave * 7.0 + aPhase;
            transformed.z += sin(ph) * aWave * 0.55 + sin(ph * 2.3) * aWave * 0.12;
            transformed.y += sin(ph * 1.7) * aWave * aWave * 0.12 - aWave * aWave * 0.28;
          }`,
        );
    };
    const clothCompile = mat.onBeforeCompile;
    mat.onBeforeCompile = (shader, renderer) => {
      clothCompile(shader, renderer);
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying vec2 vClothUv;')
        .replace(
          '#include <color_fragment>',
          `#include <color_fragment>
          float u = vClothUv.x, t = vClothUv.y;
          float peak = max(.70 - abs(u-.48)*1.6, .58 - abs(u-.70)*1.8);
          float aa = max(fwidth(t), .001);
          float mountain = (1.0-smoothstep(peak-aa,peak+aa,t)) * smoothstep(.28-aa,.28+aa,t)
            * step(.23,u) * (1.0-step(.88,u));
          float hem = max(1.0-step(.045,u), max(1.0-step(.035,t),step(.965,t)));
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.89,.80,.63), max(mountain,hem));`,
        );
    };
    mat.customProgramCacheKey = () => 'pinepeak-beacon-flag';
    const mesh = new THREE.Mesh(flagGeo, mat);
    mesh.name = 'beacon-flags';
    mesh.castShadow = false;
    // The vertex shader moves vertices a little: never cull on the tight box.
    mesh.frustumCulled = false;
    group.add(mesh);
    disposables.push(flagGeo, mat);
  }
  return {
    group,
    update() {
      time.value = performance.now() / 1000;
    },
    dispose() {
      for (const d of disposables) d.dispose();
      group.removeFromParent();
    },
  };
}

import * as THREE from 'three';
import { hash01 } from '../../../simulation/mountain/pinepeak/noise';
import { LAKE, VILLAGE } from '../../../simulation/mountain/pinepeak/pinepeakLayout';
import { VILLAGE_MODEL_SIZE, type VillageModel } from './villageCollisionTemplates';
import {
  BUILDING_TYPES,
  buildingTypeFor,
  type BuildingType,
} from './pinepeakVillageTypes';

/**
 * Village LAYOUT: where the buildings stand. Chalets ring the southern half
 * of the plaza around the lodge and the chapel, plus a hamlet by Crystal
 * Lake; each lot is one datum — geometry spec, ground and collider box —
 * computed together so what you see is what you hit.
 */

/** One building lot: where a building stands, how big, which model. */
export interface ChaletSpec {
  x: number;
  z: number;
  width: number;
  depth: number;
  floors: number;
  yaw: number;
  wood: number;
  kind?: 'chalet' | 'lodge' | 'chapel';
  /** Blender building type (regular buildings; lodge/chapel stay procedural). */
  type?: BuildingType;
}

/** The generated model a building is drawn (and collided) as: its type, or
 *  the lodge and the chapel by kind. Null for a plain procedural chalet. */
export function villageModelOf(spec: Pick<ChaletSpec, 'type' | 'kind'>): VillageModel | null {
  if (spec.type) return spec.type;
  if (spec.kind === 'lodge') return 'LODGE';
  if (spec.kind === 'chapel') return 'CHAPEL';
  return null;
}

/** A model scaled to a building's footprint: walls to the footprint, heights
 *  by the mean of the two (the art is stretched as little as possible). */
export function villageModelScale(
  spec: Pick<ChaletSpec, 'width' | 'depth'>,
  model: VillageModel,
): THREE.Vector3 {
  const n = VILLAGE_MODEL_SIZE[model];
  const sx = spec.width / n.width;
  const sz = spec.depth / n.depth;
  return new THREE.Vector3(sx, (sx + sz) / 2, sz);
}

/** One home for the storey height (buildChalet geometry + collider height):
 *  any building spec (plain or typed — only the lodge differs). */
export function chaletFloorH(spec: Omit<ChaletSpec, 'type'>): number {
  return spec.kind === 'lodge' ? 3.4 : 3.1;
}

export interface BuildingFootprint {
  x: number;
  z: number;
  /** Ground height under the footprint (lowest corner). */
  y: number;
  width: number;
  depth: number;
  height: number;
  yaw: number;
}

/** Rejects a building footprint (center + radius) — piste corridors. */
export type BuildingFilter = (x: number, z: number, radius: number) => boolean;

function villageSpecs(blocked: BuildingFilter): ChaletSpec[] {
  const specs: ChaletSpec[] = [];
  const cx = VILLAGE.x;
  const cz = VILLAGE.z;
  // Central lodge facing the plaza (north), tight on the square's south edge.
  specs.push({
    x: cx,
    z: cz - 60,
    width: VILLAGE_MODEL_SIZE.LODGE.width,
    depth: VILLAGE_MODEL_SIZE.LODGE.depth,
    floors: 3,
    yaw: 0,
    wood: 0x7b4a2b,
    kind: 'lodge',
  });
  // Clock-tower chapel on the plaza's west side: the tower is the village's
  // silhouette from the piste.
  specs.push({
    x: cx - 58,
    z: cz - 26,
    width: VILLAGE_MODEL_SIZE.CHAPEL.width,
    depth: VILLAGE_MODEL_SIZE.CHAPEL.depth,
    floors: 2,
    yaw: Math.atan2(58, 26) - 0.15,
    wood: 0xe0d6c4,
    kind: 'chapel',
  });
  // Rings of chalets packed tight around a small square (~55-60 % of the old
  // spacing: radius 40-112 m instead of 78-198 m). The north half stays open:
  // every piste finishes there and the Summit Express loads north-east.
  // Sectors are in degrees (0 = +x/east, 90 = +z/north).
  const rings: Array<{ radius: number; sectors: Array<[number, number]>; gap: number }> = [
    { radius: 44, sectors: [[205, 335]], gap: 15 },
    { radius: 61, sectors: [[196, 344]], gap: 16 },
    {
      radius: 79,
      sectors: [
        [182, 358],
        [-10, 6],
      ],
      gap: 17,
    },
    { radius: 97, sectors: [[178, 362]], gap: 18 },
    { radius: 113, sectors: [[176, 364]], gap: 19 },
  ];
  const taken: Array<{ x: number; z: number; r: number }> = specs.map((sp) => ({
    x: sp.x,
    z: sp.z,
    r: Math.hypot(sp.width, sp.depth) / 2,
  }));
  let seed = 1;
  rings.forEach((ring, ringIndex) => {
    for (const [a0, a1] of ring.sectors) {
      const arc = (((a1 - a0) * Math.PI) / 180) * ring.radius;
      const count = Math.max(1, Math.floor(arc / ring.gap));
      for (let i = 0; i < count; i++) {
        seed++;
        const deg = a0 + ((a1 - a0) * (i + 0.5)) / count + (hash01(seed, 3, 11) - 0.5) * 5;
        const a = (deg * Math.PI) / 180;
        const r = ring.radius + (hash01(seed, 5, 11) - 0.5) * 8;
        const x = cx + Math.cos(a) * r;
        const z = cz + Math.sin(a) * r;
        const type = buildingTypeFor(Math.min(3, ringIndex), hash01(seed, 23, 11));
        const nominal = BUILDING_TYPES[type];
        // ±10% on the authored size, the same on every axis: variety without
        // stretching the model.
        const size = 0.92 + hash01(seed, 9, 11) * 0.18;
        const width = nominal.width * size;
        const depth = nominal.depth * size;
        const radius = Math.hypot(width, depth) / 2;
        if (taken.some((t) => Math.hypot(t.x - x, t.z - z) < t.r + radius + 1.5)) continue;
        if (blocked(x, z, radius)) continue;
        taken.push({ x, z, r: radius });
        specs.push({
          x,
          z,
          width,
          depth,
          floors: 2 + Math.floor(hash01(seed, 17, 11) * 2),
          yaw: Math.atan2(cx - x, cz - z) + (hash01(seed, 7, 11) - 0.5) * 0.25,
          wood: WOODS[Math.floor(hash01(seed, 19, 11) * WOODS.length)]!,
          type,
        });
      }
    }
  });
  // Hamlet by Crystal Lake.
  const hamlet: BuildingType[] = ['AFRAME', 'STONEHOUSE', 'CHALET', 'AFRAME'];
  for (let i = 0; i < 4; i++) {
    const a = 0.2 + i * 0.35;
    const type = hamlet[i]!;
    specs.push({
      x: LAKE.x + Math.cos(a) * (LAKE.rx + 40) + 30,
      z: LAKE.z - Math.sin(a) * (LAKE.rz + 35) - 20,
      width: BUILDING_TYPES[type].width,
      depth: BUILDING_TYPES[type].depth,
      floors: 2,
      yaw: a + Math.PI,
      wood: WOODS[i % WOODS.length]!,
      type,
    });
  }
  return specs.filter((sp) => !blocked(sp.x, sp.z, Math.hypot(sp.width, sp.depth) / 2));
}

/** Chalet body colours the layout picks from (see villageChaletGeometry). */
const WOODS = [0x7b4a2b, 0x8c5a35, 0x6a3f27, 0x94643d];

function minCornerY(s: ChaletSpec, groundY: (x: number, z: number) => number): number {
  let y = Infinity;
  for (const [dx, dz] of [
    [-1, -1],
    [1, -1],
    [-1, 1],
    [1, 1],
    [0, 0],
  ] as const) {
    const lx = (dx * s.width) / 2;
    const lz = (dz * s.depth) / 2;
    const x = s.x + Math.cos(s.yaw) * lx + Math.sin(s.yaw) * lz;
    const z = s.z - Math.sin(s.yaw) * lx + Math.cos(s.yaw) * lz;
    y = Math.min(y, groundY(x, z));
  }
  return y - 0.4;
}

/** One chalet as ONE datum: geometry spec + collider box, computed together
 *  so what you see is what you hit (no second generation pass to diverge). */
export interface VillageBuilding {
  spec: ChaletSpec;
  /** Ground under the lowest corner — the body's base. */
  baseY: number;
  /** Collider box (slightly wider, sunk 0.4 m into the snow). */
  footprint: BuildingFootprint;
}

function modelHeight(spec: ChaletSpec): number | null {
  const model = villageModelOf(spec);
  return model ? VILLAGE_MODEL_SIZE[model].height * villageModelScale(spec, model).y : null;
}

export function villageBuildings(
  groundY: (x: number, z: number) => number,
  blocked: BuildingFilter,
): VillageBuilding[] {
  return villageSpecs(blocked).map((spec) => {
    const baseY = minCornerY(spec, groundY);
    return {
      spec,
      baseY,
      footprint: {
        x: spec.x,
        z: spec.z,
        y: baseY - 0.4,
        width: spec.width + 0.4,
        depth: spec.depth + 0.4,
        height: modelHeight(spec) ?? 1 + spec.floors * chaletFloorH(spec),
        yaw: spec.yaw,
      },
    };
  });
}

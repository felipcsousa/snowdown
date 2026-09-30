import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { hash01 } from '../../../simulation/mountain/pinepeak/noise';
import type { AmbientPropTemplates } from './pinepeakLibrary';
import type { ObstacleColliderBuilder } from './pinepeakColliders';
import { PROP_SCALE, WILDLIFE_SCALE } from './pinepeakScale';

/**
 * Ambient set dressing (tools/blender/import_ai_props.py → ambient-props.glb):
 * café terraces, snowmen, ski benches and a fire pit around the village and
 * the base stations, ski-patrol toboggans at the lift tops, an igloo off the
 * beaten track, and the odd fox / ibex watching the pistes from the tree line
 * and the crags. A handful of hand-placed spots, not scatter: each is a small
 * story, and the count stays low on purpose.
 *
 * The spots are DATA on purpose (same pattern as the board racks and the
 * snowcats): pinepeakWorld.placePinePeakScenery reads the same list to bake
 * the colliders and to keep the forest clear, tests/pinepeakAmbientProps.test.ts
 * asserts every spot against the pistes, lifts, pads, buildings and the other
 * props, so what you see is what you hit.
 *
 * Templates face glTF +Z (Blender −Y), so `yaw: 0` points a prop's front at
 * +Z (uphill, project-wide); `facing()` turns it toward a point instead.
 */

export const AMBIENT_KINDS = [
  'fox',
  'ibex',
  'snowman',
  'cafe',
  'toboggan',
  'firepit',
  'igloo',
  'skibench',
] as const;
export type AmbientKind = (typeof AMBIENT_KINDS)[number];

export interface AmbientSpot {
  kind: AmbientKind;
  x: number;
  z: number;
  yaw: number;
  /** Uniform size multiplier (a small snowman is a child's). Default 1. */
  scale?: number;
  /** Props of one zone bake into one mesh, culled together. */
  zone: string;
}

/** Footprint radius (m) of each kind at scale 1: the keep-out the tests use. */
export const AMBIENT_RADIUS: Record<AmbientKind, number> = {
  fox: 0.5,
  ibex: 0.8,
  snowman: 0.75,
  cafe: 1.5,
  toboggan: 1.2,
  firepit: 2.2,
  igloo: 2.3,
  skibench: 1.1,
};

/** Wildlife is alive: never solid, and it idles (see `updateWildlife`). */
export const AMBIENT_WILDLIFE: readonly AmbientKind[] = ['fox', 'ibex'];

/**
 * Collider boxes (footprint × height, centred on the spot, yawed with it) for
 * the solid kinds: a rider hits a table, a snowman, the fire-pit logs, the
 * igloo dome and a bench. Toboggans lie flat (30 cm) and animals are never
 * solid, so they have none.
 */
export const AMBIENT_BOX: Partial<Record<AmbientKind, { w: number; d: number; h: number }>> = {
  cafe: { w: 1.9, d: 1.9, h: 2.4 },
  snowman: { w: 0.95, d: 0.95, h: 1.7 },
  firepit: { w: 2.6, d: 2.2, h: 0.8 },
  igloo: { w: 3.3, d: 3.3, h: 2.2 },
  skibench: { w: 1.6, d: 1.0, h: 0.9 },
};

/** Yaw that turns a prop's front toward a point. */
export function facing(x: number, z: number, toX: number, toZ: number): number {
  return Math.atan2(toX - x, toZ - z);
}

// Plaza centre (pinepeakLayout.VILLAGE): props on the square face it.
const PLAZA = { x: 30, z: -950 } as const;
const toPlaza = (x: number, z: number): number => facing(x, z, PLAZA.x, PLAZA.z);

function s(
  zone: string,
  kind: AmbientKind,
  x: number,
  z: number,
  yaw: number,
  scale?: number,
): AmbientSpot {
  return scale === undefined ? { kind, x, z, yaw, zone } : { kind, x, z, yaw, scale, zone };
}

/** Wildlife: the one shared cap (a true-size fox is a two-pixel speck). */
const FOX_SCALE = WILDLIFE_SCALE;
const IBEX_SCALE = WILDLIFE_SCALE;

export const AMBIENT_SPOTS: readonly AmbientSpot[] = [
  // --- Base Village: café terraces on the plaza side of three shops (the
  // ring-0 frontage), a fire pit and a snowman family on the open square,
  // ski benches by the lamp ring.
  s('village', 'cafe', 18.6, -1014.9, 0.4),
  s('village', 'cafe', 13.2, -1014.1, 1.9),
  s('village', 'cafe', 7.9, -1013.3, 3.3),
  s('village', 'cafe', 49.9, -1017.3, 0.9),
  s('village', 'cafe', 44.6, -1018.6, 2.6),
  s('village', 'cafe', -30.9, -980.0, 1.2),
  s('village', 'cafe', -33.3, -975.2, 2.8),
  s('village', 'firepit', -8, -978, 0.6),
  s('village', 'skibench', 66, -1000, toPlaza(66, -1000)),
  s('village', 'skibench', -46, -984, toPlaza(-46, -984)),
  s('village', 'snowman', 58, -983, toPlaza(58, -983)),
  s('village', 'snowman', 61.5, -980.5, toPlaza(61.5, -980.5) + 0.3, 0.7),
  // --- Summit Express base: a terrace beside the plaza, benches and
  // snowmen along the queue side.
  s('express-base', 'cafe', 172, -794, 0.7),
  s('express-base', 'cafe', 172, -799.5, 2.1),
  s('express-base', 'cafe', 177, -796.7, 4.0),
  s('express-base', 'skibench', 138, -812, Math.PI * 0.5),
  s('express-base', 'skibench', 178, -808, Math.PI * 0.5),
  s('express-base', 'snowman', 128, -786, facing(128, -786, 150, -800)),
  s('express-base', 'snowman', 131, -782, facing(131, -782, 150, -800), 0.7),
  // --- Pine Lift and Ridge Lift bases: a snowman and a bench each.
  s('pine-base', 'snowman', -933, -279, Math.PI),
  s('pine-base', 'skibench', -940, -281, Math.PI + 0.3),
  s('ridge-base', 'snowman', 982, -232, Math.PI),
  s('ridge-base', 'skibench', 989, -238, Math.PI - 0.3),
  // --- Ski patrol toboggans parked beside the top stations.
  s('summit-top', 'toboggan', 8, 874, 0.9),
  s('pine-top', 'toboggan', -505.5, 633, 2.4),
  s('ridge-top', 'toboggan', 391, 658, 0.3),
  // --- Easter egg: an igloo in a clearing off the Lake Route.
  s('igloo', 'igloo', -726, -448, 0.8),
  // --- Foxes on open snow at the tree line, 14 m off a piste edge with a clear
  // line of sight from it (tests/pinepeakAmbientProps asserts the distances).
  s('fox', 'fox', 593.2, -4.1, 2.0, FOX_SCALE),
  s('fox', 'fox', -786.5, -321.5, 4.1, FOX_SCALE),
  s('fox', 'fox', -274.9, -715.3, 1.0, FOX_SCALE),
  s('fox', 'fox', 939, -371.8, 3.2, FOX_SCALE),
  s('fox', 'fox', 728, -556.2, 5.0, FOX_SCALE),
  s('fox', 'fox', 277.5, -826.7, 2.4, FOX_SCALE),
  // --- Ibex on the crags high above the pines.
  s('ibex', 'ibex', -283.6, 646.5, 0.6, IBEX_SCALE),
  s('ibex', 'ibex', -238.7, 658.1, 5.2, IBEX_SCALE * 0.85),
  s('ibex', 'ibex', 309.2, 728, 2.2, IBEX_SCALE),
  s('ibex', 'ibex', -261.6, 868.4, 4.4, IBEX_SCALE),
  s('ibex', 'ibex', -136.1, 600.1, 1.4, IBEX_SCALE),
  s('ibex', 'ibex', -586.3, 92.8, 3.4, IBEX_SCALE),
];

/** Kinds that move: their spots are instanced, not baked into a zone mesh. */
const isWildlife = (kind: AmbientKind): boolean => AMBIENT_WILDLIFE.includes(kind);

// ---------------------------------------------------------------------------
// placement
// ---------------------------------------------------------------------------

/** How far the base sinks into the snow. */
const SINK_M = 0.05;

type GroundY = (x: number, z: number) => number;

/** Kinds a person touches share the one stylised PROP_SCALE (P22). */
const HUMAN_SCALE_KINDS: readonly AmbientKind[] = [
  'snowman',
  'cafe',
  'toboggan',
  'firepit',
  'skibench',
];

/** Final size multiplier: spot variation × the shared human-scale factor. */
export function ambientScale(spot: AmbientSpot): number {
  const base = HUMAN_SCALE_KINDS.includes(spot.kind) ? PROP_SCALE : 1;
  return base * (spot.scale ?? 1);
}
const scaleOf = ambientScale;

/** Ground height the prop stands on: the lowest under its footprint. */
export function ambientBaseY(spot: AmbientSpot, groundY: GroundY): number {
  const r = AMBIENT_RADIUS[spot.kind] * scaleOf(spot) * 0.7;
  let low = groundY(spot.x, spot.z);
  for (const [dx, dz] of [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
  ] as const) {
    low = Math.min(low, groundY(spot.x + dx * r, spot.z + dz * r));
  }
  return low - SINK_M;
}

/** Steepest tilt an animal takes from a slope (rad): a ledge, not a wall. */
const MAX_TILT = 0.5;

/**
 * World matrix of a spot. Solid props stand upright on the lowest ground under
 * them (a level table on a gentle slope buries its uphill legs rather than
 * floating the downhill ones); toboggans and animals lie on the terrain plane.
 */
export function ambientMatrix(
  spot: AmbientSpot,
  groundY: GroundY,
  out = new THREE.Matrix4(),
): THREE.Matrix4 {
  const k = scaleOf(spot);
  const scale = new THREE.Vector3(k, k, k);
  const yawQ = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, spot.yaw, 0));
  if (spot.kind === 'toboggan' || isWildlife(spot.kind)) {
    const r = AMBIENT_RADIUS[spot.kind] * k;
    const dx = (groundY(spot.x + r, spot.z) - groundY(spot.x - r, spot.z)) / (2 * r);
    const dz = (groundY(spot.x, spot.z + r) - groundY(spot.x, spot.z - r)) / (2 * r);
    const normal = new THREE.Vector3(-dx, 1, -dz).normalize();
    const tilt = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), normal);
    // Cap the lean (a steep crag would otherwise pitch the animal over).
    const angle = 2 * Math.acos(Math.min(1, tilt.w));
    if (angle > MAX_TILT) tilt.slerp(new THREE.Quaternion(), 1 - MAX_TILT / angle);
    const y = groundY(spot.x, spot.z) - SINK_M;
    return out.compose(new THREE.Vector3(spot.x, y, spot.z), tilt.multiply(yawQ), scale);
  }
  return out.compose(new THREE.Vector3(spot.x, ambientBaseY(spot, groundY), spot.z), yawQ, scale);
}

/** Circles (x, z, radius) the forest and boulders must keep clear of. */
export function ambientKeepOuts(): Array<{ x: number; z: number; radius: number }> {
  return AMBIENT_SPOTS.map((spot) => ({
    x: spot.x,
    z: spot.z,
    radius: AMBIENT_RADIUS[spot.kind] * scaleOf(spot) + 1.5,
  }));
}

/** Is (x, z) too close to a prop for a standing figure (plaza crowd)? */
export function ambientBlocksStanding(x: number, z: number): boolean {
  return AMBIENT_SPOTS.some(
    (spot) =>
      !isWildlife(spot.kind) &&
      Math.hypot(spot.x - x, spot.z - z) < AMBIENT_RADIUS[spot.kind] * scaleOf(spot) + 0.9,
  );
}

/** Solid props' colliders (same base height the visuals use). */
export function addAmbientColliders(builder: ObstacleColliderBuilder, groundY: GroundY): void {
  for (const spot of AMBIENT_SPOTS) {
    const box = AMBIENT_BOX[spot.kind];
    if (!box) continue;
    const k = scaleOf(spot);
    builder.addBox(
      spot.x,
      ambientBaseY(spot, groundY),
      spot.z,
      box.w * k,
      box.h * k,
      box.d * k,
      spot.yaw,
    );
  }
}

// ---------------------------------------------------------------------------
// visuals
// ---------------------------------------------------------------------------

/** Statics beyond this distance (m) from the camera are not drawn at all. */
const STATIC_VISIBLE_M = 450;
/** Wildlife is only worth animating (and drawing) this close (m). */
const WILDLIFE_VISIBLE_M = 320;

export interface AmbientPropVisuals {
  group: THREE.Group;
  /** Culls by distance and idles the wildlife (cheap: a dozen matrices). */
  update(camera: THREE.Camera, timeSec: number): void;
  dispose(): void;
}

interface WildInstance {
  spot: AmbientSpot;
  base: THREE.Matrix4;
  seed: number;
}

interface WildKind {
  mesh: THREE.InstancedMesh;
  instances: WildInstance[];
  /** Radians the animal sways / turns its whole body about its yaw. */
  sway: number;
  /** Seconds between glances (each one turns the animal a little). */
  glance: number;
}

/**
 * Bakes the statics into one mesh per zone (a village terrace, one base
 * station…: each culls on its own) and instances the wildlife per kind.
 */
export function buildAmbientProps(
  templates: AmbientPropTemplates,
  groundY: GroundY,
  spots: readonly AmbientSpot[] = AMBIENT_SPOTS,
): AmbientPropVisuals {
  const group = new THREE.Group();
  group.name = 'pinepeak-ambient-props';
  const material = new THREE.MeshStandardMaterial({
    vertexColors: true,
    flatShading: true,
    roughness: 0.85,
  });

  // --- statics: one merged mesh per zone ---
  const zones = new Map<string, THREE.BufferGeometry[]>();
  for (const spot of spots) {
    const template = templates[spot.kind];
    if (!template || isWildlife(spot.kind)) continue;
    const m = ambientMatrix(spot, groundY);
    const piece = template.clone().applyMatrix4(m);
    // A negative determinant never happens (uniform positive scale), so the
    // winding is safe to keep.
    const list = zones.get(spot.zone) ?? [];
    list.push(piece);
    zones.set(spot.zone, list);
  }
  const zoneMeshes: THREE.Mesh[] = [];
  for (const [zone, pieces] of zones) {
    const merged = mergeGeometries(pieces)!;
    for (const p of pieces) p.dispose();
    merged.computeBoundingSphere();
    const mesh = new THREE.Mesh(merged, material);
    mesh.name = `ambient-${zone}`;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
    zoneMeshes.push(mesh);
  }

  // --- wildlife: one InstancedMesh per kind ---
  const wild: WildKind[] = [];
  for (const kind of AMBIENT_WILDLIFE) {
    const template = templates[kind];
    const list = spots.filter((spot) => spot.kind === kind);
    if (!template || list.length === 0) continue;
    const mesh = new THREE.InstancedMesh(template, material, list.length);
    mesh.name = `ambient-${kind}`;
    mesh.frustumCulled = false; // the instances are spread over the mountain
    mesh.castShadow = false;
    mesh.receiveShadow = true;
    const instances = list.map((spot, i) => ({
      spot,
      base: ambientMatrix(spot, groundY),
      seed: hash01(Math.round(spot.x), Math.round(spot.z), 41 + i),
    }));
    instances.forEach((inst, i) => mesh.setMatrixAt(i, inst.base));
    mesh.instanceMatrix.needsUpdate = true;
    mesh.visible = false; // nothing until the camera is near one
    group.add(mesh);
    wild.push({
      mesh,
      instances,
      sway: kind === 'fox' ? 0.5 : 0.28,
      glance: kind === 'fox' ? 7 : 11,
    });
  }

  const cam = new THREE.Vector3();
  const turn = new THREE.Quaternion();
  const up = new THREE.Vector3(0, 1, 0);
  const local = new THREE.Matrix4();
  const breathScale = new THREE.Vector3();
  const hidden = new THREE.Matrix4().makeScale(0, 0, 0);
  let lastWild = -1;

  return {
    group,
    update(camera, timeSec) {
      camera.getWorldPosition(cam);
      for (const mesh of zoneMeshes) {
        const sphere = mesh.geometry.boundingSphere!;
        mesh.visible = sphere.center.distanceTo(cam) < STATIC_VISIBLE_M + sphere.radius;
      }
      // Wildlife idles at ~12 Hz: it is a slow turn of the head and body.
      if (timeSec - lastWild < 0.08) return;
      lastWild = timeSec;
      for (const kind of wild) {
        let any = false;
        kind.instances.forEach((inst, i) => {
          const near = Math.hypot(inst.spot.x - cam.x, inst.spot.z - cam.z) < WILDLIFE_VISIBLE_M;
          if (!near) {
            kind.mesh.setMatrixAt(i, hidden);
            return;
          }
          any = true;
          // Glances: every `glance` s the animal eases round to a new heading.
          const t = timeSec / kind.glance + inst.seed * 10;
          const step = Math.floor(t);
          const ease = THREE.MathUtils.smoothstep(t - step, 0, 0.18);
          const heading = (hash01(step, Math.round(inst.seed * 97), 7) - 0.5) * 2;
          const previous = (hash01(step - 1, Math.round(inst.seed * 97), 7) - 0.5) * 2;
          const yaw = kind.sway * THREE.MathUtils.lerp(previous, heading, ease);
          // A slow breath on top (a whisker of vertical scale).
          const breath = 1 + Math.sin(timeSec * 1.7 + inst.seed * 6.28) * 0.012;
          turn.setFromAxisAngle(up, yaw);
          local.makeRotationFromQuaternion(turn).scale(breathScale.set(1, breath, 1));
          kind.mesh.setMatrixAt(i, local.premultiply(inst.base));
        });
        kind.mesh.visible = any;
        kind.mesh.instanceMatrix.needsUpdate = true;
      }
    },
    dispose() {
      for (const child of group.children) {
        if (child instanceof THREE.Mesh && !(child instanceof THREE.InstancedMesh)) {
          child.geometry.dispose();
        }
        if (child instanceof THREE.InstancedMesh) child.dispose();
      }
      material.dispose();
      group.removeFromParent();
    },
  };
}

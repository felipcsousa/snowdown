import * as THREE from 'three';
import type { Group as ThreeGroup } from 'three';
import type { MountainDefinition } from '../MountainDefinition';

export interface DreamMountainSource {
  scene: ThreeGroup;
  definition: MountainDefinition;
}

/** Metres, Y up, downhill -Z. The showcase is separate from real-world content. */
export const DREAM = {
  length: 4400,
  // r41 speed-feel: 56 -> 44 m — a 56 m highway reads slow; 44 m keeps
  // the showcase grand but puts both marker edges closer to the rider.
  width: 44,
  feather: 18,
  summitY: 1420,
  minZ: -4800,
  maxZ: 200,
  halfExtent: 1100,
  rowStep: 8,
} as const;

function smooth(a: number, b: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

/** An S with zero entry tangent; no angular joins or switchback creases. */
export function dreamCenterX(z: number): number {
  const distance = Math.max(0, Math.min(DREAM.length, -z));
  return 240 * Math.sin((distance / DREAM.length) * Math.PI * 2) * smooth(0, 350, distance);
}

/** Constant 16.7 degree pitch, then a 600 m concave runout (no launch lip). */
function profile(z: number): number {
  if (z > 0) return DREAM.summitY + 0.3 * z - 0.001 * z * z;
  if (z >= -4000) return DREAM.summitY + 0.3 * z;
  const d = Math.min(600, -z - 4000);
  return 220 - 0.3 * d + 0.00025 * d * d;
}

/**
 * Base village pad (P11, user call): the runout flattens into the resort
 * base so the whole village sits on near-flat ground instead of perching on
 * descent shoulders. Lanes ride down the blend into the pad — a natural
 * finish flat.
 */
export const BASE_PAD = {
  y: 150,
  zStart: 4000,
  zFull: 4300,
  xCenter: -60,
  xHalf: 430,
  xFeather: 210,
} as const;

function basePadMask(x: number, z: number): number {
  return (
    smooth(BASE_PAD.zStart, BASE_PAD.zFull, -z) *
    (1 - smooth(BASE_PAD.xHalf, BASE_PAD.xHalf + BASE_PAD.xFeather, Math.abs(x - BASE_PAD.xCenter)))
  );
}

/** Smooth valley floor at the groom, faceted secondary ridges away from it. */
export function dreamHeight(x: number, z: number): number {
  const offset = x - dreamCenterX(z);
  const away = smooth(55, 300, Math.abs(offset));
  const ridge =
    145 * Math.exp(-((x + 520) ** 2 / 90000 + (z + 1250) ** 2 / 220000)) +
    180 * Math.exp(-((x - 580) ** 2 / 110000 + (z + 2500) ** 2 / 270000)) +
    110 * Math.exp(-((x + 580) ** 2 / 95000 + (z + 3350) ** 2 / 180000));
  const facets = 13 * Math.sin(x / 90 + z / 190) * Math.sin(z / 145);
  // Village shelf: flatten the shoulder under the hamlet (offset ~55 at
  // z ≈ −1800 center, wide σ so the sight-line from up-slope at z≈−1680
  // clears too) so its brown bodies clear the local crest when viewed from
  // up-slope — without it the shoulder bump hides everything but roof tips.
  const shelf = Math.exp(-((offset - 55) ** 2 / (2 * 65 ** 2) + (z + 1800) ** 2 / (2 * 240 ** 2)));
  // Transplanted-green valleys (P11): each green needs the same channel
  // treatment as the S or the S bowl's grade floods its corridor. Inside 46 m
  // of ANY lane the flank is suppressed to 5%, ramping back to full by 160 m
  // (lanes are ≥90 m apart, so the min-distance union never crosses); a
  // shallow parabolic dish along the nearest trace steers a neutral rider.
  const dP = dreamLaneDistance(x, z);
  const pAway = smooth(46, 160, dP);
  const pChannel = -0.00035 * dP * dP * (1 - pAway);
  const shoulder =
    (-0.00015 * offset * offset + ridge + facets) * (1 - 0.92 * shelf) * (0.05 + 0.95 * pAway) +
    pChannel;
  // No lateral or short-wave perturbation within the groom/feather corridor.
  const h = profile(z) + away * shoulder;
  const bm = basePadMask(x, z);
  return h + (BASE_PAD.y - h) * bm;
}

// Village connector run (r12): branches off the main S beside the village
// quarter and rejoins it lower down — target's resort has a piste network,
// not a single ribbon. Segments are precomputed once (deterministic).
const CONNECTOR_SEGMENTS: ReadonlyArray<readonly [number, number, number, number]> = (() => {
  const pts: Array<readonly [number, number]> = [];
  for (let z = -1600; z >= -2350; z -= 125) pts.push([dreamCenterX(z) + 70, z] as const);
  const segs: Array<readonly [number, number, number, number]> = [];
  for (let i = 0; i < pts.length - 1; i++) {
    segs.push([pts[i]![0], pts[i]![1], pts[i + 1]![0], pts[i + 1]![1]]);
  }
  return segs;
})();

type PolySegment = readonly [number, number, number, number];

/** Distance from (x,z) to a centerline polyline (segment-wise, clamped). */
function polylineDistance(x: number, z: number, segs: ReadonlyArray<PolySegment>): number {
  let best = Infinity;
  for (const [ax, az, bx, bz] of segs) {
    const dx = bx - ax,
      dz = bz - az;
    const len2 = dx * dx + dz * dz;
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / len2));
    best = Math.min(best, Math.hypot(x - (ax + dx * t), z - (az + dz * t)));
  }
  return best;
}

function connectorDistance(x: number, z: number): number {
  return polylineDistance(x, z, CONNECTOR_SEGMENTS);
}

/** Centerline x of a waypoint trace at z (linear between waypoints, clamped). */
function traceCenterX(points: ReadonlyArray<readonly [number, number]>, z: number): number {
  const [firstX, firstZ] = points[0]!;
  if (z >= firstZ) return firstX;
  for (let i = 0; i < points.length - 1; i++) {
    const [ax, az] = points[i]!;
    const [bx, bz] = points[i + 1]!;
    if (z >= bz) return ax + (bx - ax) * ((az - z) / (az - bz));
  }
  return points[points.length - 1]![0];
}

function makeSegments(points: ReadonlyArray<readonly [number, number]>): PolySegment[] {
  const segs: PolySegment[] = [];
  for (let i = 0; i < points.length - 1; i++) {
    const [ax, az] = points[i]!;
    const [bx, bz] = points[i + 1]!;
    segs.push([ax, az, bx, bz]);
  }
  return segs;
}

// Real El Colorado greens transplanted into the showcase (P11): each lane is a
// pistes.json centerline rescaled to the DREAM descent — lateral ×1.6, fall
// line ×5, anchored on free flanks so no two groom corridors overlap. The
// original S run stays. Order: top → base, [x, z].
//
//   PINGUINO-ZORROS = PISTE_83 (green 28 m), west of the S.
const PINGUINO_POINTS: ReadonlyArray<readonly [number, number]> = [
  [-348.8, -400],
  [-276.8, -1100],
  [-364.8, -1900],
  [-284.8, -2700],
  [-364.8, -3450],
  [-284.8, -4000],
];
//   ZORROS = PISTE_82 (green 26 m), west of the Pinguino haul rope — one lift,
//   two greens, like the real base central.
const ZORROS_POINTS: ReadonlyArray<readonly [number, number]> = [
  [-560, -500],
  [-480, -1200],
  [-576, -2000],
  [-488, -2800],
  [-568, -3500],
  [-480, -4300],
];
//   MIRADOR = PISTE_80 (green 30 m), east flank beyond the village plateau.
const MIRADOR_POINTS: ReadonlyArray<readonly [number, number]> = [
  [580, -500],
  [652, -1200],
  [548, -2000],
  [636, -2650],
  [572, -3300],
  [660, -4000],
];

const PINGUINO_SEGMENTS = makeSegments(PINGUINO_POINTS);
const ZORROS_SEGMENTS = makeSegments(ZORROS_POINTS);
const MIRADOR_SEGMENTS = makeSegments(MIRADOR_POINTS);

/** Distance from (x,z) to the PINGUINO-ZORROS centerline. */
export function pinguinoDistance(x: number, z: number): number {
  return polylineDistance(x, z, PINGUINO_SEGMENTS);
}

/** Centerline x of the Pinguino trace at z (linear over the real waypoints). */
export function pinguinoCenterX(z: number): number {
  return traceCenterX(PINGUINO_POINTS, z);
}

/** Centerline x of the Zorros trace at z. */
export function zorrosCenterX(z: number): number {
  return traceCenterX(ZORROS_POINTS, z);
}

/** Centerline x of the Mirador trace at z. */
export function miradorCenterX(z: number): number {
  return traceCenterX(MIRADOR_POINTS, z);
}

/** Distance to the nearest transplanted green (Pinguino/Zorros/Mirador). */
export function dreamLaneDistance(x: number, z: number): number {
  return Math.min(
    polylineDistance(x, z, PINGUINO_SEGMENTS),
    polylineDistance(x, z, ZORROS_SEGMENTS),
    polylineDistance(x, z, MIRADOR_SEGMENTS),
  );
}

export function dreamGroomWeight(x: number, z: number): number {
  if (z > 25 || z < -DREAM.length - 45) return 0;
  const main =
    1 - smooth(DREAM.width / 2, DREAM.width / 2 + DREAM.feather, Math.abs(x - dreamCenterX(z)));
  const connector = 1 - smooth(13, 31, connectorDistance(x, z));
  // Real piste widths (28/26/30 m) with the same 18 m feather as the main S.
  const pinguino = 1 - smooth(14, 32, pinguinoDistance(x, z));
  const zorros = 1 - smooth(13, 31, polylineDistance(x, z, ZORROS_SEGMENTS));
  const mirador = 1 - smooth(15, 33, polylineDistance(x, z, MIRADOR_SEGMENTS));
  return Math.max(main, connector, pinguino, zorros, mirador);
}

/** New definition per build: load-time surface seating never mutates shared data. */
export function buildDreamTerrain(): DreamMountainSource {
  const scene = new THREE.Group();
  scene.name = 'DREAM_MOUNTAIN';
  const nx = Math.floor((DREAM.halfExtent * 2) / 8) + 1;
  const nz = Math.floor((DREAM.length + 500) / DREAM.rowStep) + 1;
  const positions = new Float32Array(nx * nz * 3);
  const uv = new Float32Array(nx * nz * 2);
  const indices: number[] = [];
  for (let iz = 0; iz < nz; iz++)
    for (let ix = 0; ix < nx; ix++) {
      const x = -DREAM.halfExtent + ix * 8;
      const z = 200 - iz * DREAM.rowStep;
      const i = iz * nx + ix;
      positions[i * 3] = x;
      positions[i * 3 + 1] = dreamHeight(x, z);
      positions[i * 3 + 2] = z;
      uv[i * 2] = dreamGroomWeight(x, z);
      if (ix < nx - 1 && iz < nz - 1) {
        // CCW seen from +Y (rows step toward −z): without this winding every
        // triangle faces downward and the terrain lights up black.
        const n = i + nx;
        indices.push(i, i + 1, n, i + 1, n + 1, n);
      }
    }
  const terrainGeometry = new THREE.BufferGeometry();
  terrainGeometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  terrainGeometry.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  terrainGeometry.setIndex(indices);
  const terrain = new THREE.Mesh(terrainGeometry, new THREE.MeshBasicMaterial());
  terrain.name = 'TERRAIN_GAME';
  scene.add(terrain);
  const skirt = new THREE.Mesh(
    new THREE.CylinderGeometry(1300, 1300, 260, 32, 1, true),
    new THREE.MeshBasicMaterial(),
  );
  skirt.name = 'TERRAIN_SKIRT';
  skirt.position.set(0, -160, -DREAM.length / 2);
  scene.add(skirt);
  addDreamDressing(scene);
  scene.updateMatrixWorld(true);
  return { scene, definition: buildDreamDefinition() };
}

/**
 * Distant mountain range replacing the displaced-cylinder rings (r16): a real
 * jagged ridge ring centered on the terrain, with per-vertex height colors —
 * reads as peaks from every angle at a fraction of the fragment cost.
 */
export function buildDreamPeaks(): THREE.Mesh {
  const segs = 96;
  const radius = 3000;
  const zc = -DREAM.length / 2;
  const positions: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];
  const crest = (i: number): number => {
    const a = (i / segs) * Math.PI * 2;
    const massif = Math.pow(0.5 + 0.5 * Math.sin(a * 5.3 + 1.3), 1.5);
    const spike = Math.pow(0.5 + 0.5 * Math.sin(a * 11.1 + 4.2), 2.0);
    return 160 + 560 * massif + 250 * spike;
  };
  const baseY = -200;
  for (let i = 0; i < segs; i++) {
    const a0 = (i / segs) * Math.PI * 2;
    const a1 = ((i + 1) / segs) * Math.PI * 2;
    const ix0 = Math.round(radius * Math.cos(a0) * 10) / 10;
    const iz0 = Math.round(zc + radius * Math.sin(a0) * 10) / 10;
    const ix1 = Math.round(radius * Math.cos(a1) * 10) / 10;
    const iz1 = Math.round(zc + radius * Math.sin(a1) * 10) / 10;
    const c0 = crest(i),
      c1 = crest(i + 1);
    const v = positions.length / 3;
    // inner base vertex, then the two crest vertices (one quad per segment)
    positions.push(
      ix0,
      baseY,
      iz0,
      radius * Math.cos(a0),
      c0,
      zc + radius * Math.sin(a0),
      ix1,
      baseY,
      iz1,
      radius * Math.cos(a1),
      c1,
      zc + radius * Math.sin(a1),
    );
    const shade = (h: number): number[] => {
      const t = Math.max(0, Math.min(1, h / 890));
      return [0.78 - t * 0.08, 0.86 - t * 0.03, 1.0];
    };
    colors.push(...shade(baseY), ...shade(c0), ...shade(baseY), ...shade(c1));
    indices.push(v, v + 1, v + 2, v + 1, v + 3, v + 2);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(positions), 3));
  geometry.setAttribute('color', new THREE.BufferAttribute(new Float32Array(colors), 3));
  geometry.setIndex(indices);
  geometry.computeBoundingSphere();
  const mesh = new THREE.Mesh(
    geometry,
    new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide, fog: true }),
  );
  mesh.name = 'DREAM_PEAKS';
  mesh.frustumCulled = false;
  return mesh;
}

function addDreamDressing(scene: THREE.Group): void {
  const group = new THREE.Group();
  group.name = 'DREAM_DRESSING';
  // Village quarter + summit landmark moved to the Blender-authored library
  // (r9 hybrid pipeline, instanced in GameApp via dreamLibrary.ts); the
  // procedural connector chalets were retired with it — the village now
  // lives on the flat base pad. The net/signs below stay code-authored.
  const net = new THREE.Mesh(
    new THREE.PlaneGeometry(170, 5, 17, 2),
    new THREE.MeshStandardMaterial({ color: 0xf06422, wireframe: true }),
  );
  const netZ = -1500;
  const netX = dreamCenterX(netZ) + 34;
  net.name = 'DRESS_SAFETY_NET';
  net.position.set(netX, dreamHeight(netX, netZ) + 3, netZ);
  net.rotation.y = Math.atan2(dreamCenterX(netZ + 1) - dreamCenterX(netZ - 1), 2);
  group.add(net);
  const signPost = new THREE.MeshBasicMaterial({ color: 0xe8722a });
  const signFace = new THREE.MeshBasicMaterial({ color: 0xd23b2f });
  for (const [i, z] of [-900, -2600].entries()) {
    const x = dreamCenterX(z) - 30;
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.12, 3.5, 8), signPost);
    post.position.set(x, dreamHeight(x, z) + 1.75, z);
    post.name = `DRESS_ROUND_SIGN_${i + 1}`;
    group.add(post);
    const face = new THREE.Mesh(new THREE.CylinderGeometry(0.9, 0.9, 0.12, 16), signFace);
    face.position.set(x, dreamHeight(x, z) + 3.5, z);
    face.rotation.x = Math.PI / 2;
    face.name = `DRESS_ROUND_SIGN_${i + 1}_FACE`;
    group.add(face);
  }
  scene.add(group);
}

/** Deterministic placement hash (matches placement.ts contract). */
export function dreamHash(x: number, z: number): number {
  const s = Math.sin(x * 127.1 + z * 311.7) * 43758.5453;
  return s - Math.floor(s);
}

export function buildDreamDefinition(): MountainDefinition {
  const surface = (x: number, z: number, lift = 0) => ({ x, y: dreamHeight(x, z) + lift, z });
  const centerline = Array.from({ length: DREAM.length / 40 + 1 }, (_, i) => {
    const z = -i * 40;
    return surface(dreamCenterX(z), z);
  });
  // Straight haul ropes on each shoulder. Interior waypoints are towers,
  // spaced ~120 m horizontally, not corners in a winding chairlift.
  const makePath = (x: number, zTop: number, zBottom: number, count: number, clearance: number) =>
    Array.from({ length: count }, (_, i) => {
      const z = zBottom + ((zTop - zBottom) * i) / (count - 1);
      return surface(x, z, clearance);
    });
  const bottom = surface(-195, -4460);
  const top = surface(-195, 40);
  const bottom2 = surface(430, -2620);
  const top2 = surface(430, -240);
  // Pinguino haul: straight line on the WEST flank, outside both the S bends
  // and the Pinguino lane (lane edge ≥ −379, S feather edge ≥ −304 at the
  // z≈−3300 pinch) so no tower ever stands on groomed snow. P12.2 B: the
  // BOTTOM moved onto the drained base pad (z −3960 sat on the runout ramp
  // 70 m above every finish drain — boarding required an impossible climb).
  const bottom3 = surface(-420, -4380);
  const top3 = surface(-420, -440);
  return {
    id: 'dream',
    name: 'DREAM Alpine Resort',
    spawnPoints: [
      { id: 'spawn-summit-plaza', position: surface(0, -20, 1), yawDeg: 0 },
      { id: 'dream-lift-exit', position: surface(-295, 15, 1), yawDeg: -90 },
      { id: 'dream-lift-exit-2', position: surface(400, -220, 1), yawDeg: 90 },
      // P12.2 B: exit above BOTH west starts (was (−398,−465), 35 m BELOW the
      // Pinguino gate — disembark left the start region unclimbable).
      { id: 'dream-lift-exit-3', position: surface(-430, -410, 1), yawDeg: 0 },
    ],
    pistes: [
      {
        id: 'dream-main',
        name: 'DREAM S',
        difficulty: 'blue',
        centerline,
        width: DREAM.width,
        startRegionId: 'dream-run-start',
      },
      {
        id: 'dream-village',
        name: 'VILLAGE RUN',
        difficulty: 'blue',
        centerline: CONNECTOR_SEGMENTS.map(([ax, az]) => surface(ax, az)),
        width: 26,
        startRegionId: 'dream-run-start',
      },
      {
        id: 'dream-pinguino',
        name: 'PINGUINO-ZORROS',
        difficulty: 'green',
        centerline: PINGUINO_POINTS.map(([x, z]) => surface(x, z)),
        width: 28,
        startRegionId: 'dream-run-start-pinguino',
      },
      {
        id: 'dream-zorros',
        name: 'ZORROS',
        difficulty: 'green',
        centerline: ZORROS_POINTS.map(([x, z]) => surface(x, z)),
        width: 26,
        startRegionId: 'dream-run-start-zorros',
      },
      {
        id: 'dream-mirador',
        name: 'MIRADOR',
        difficulty: 'green',
        centerline: MIRADOR_POINTS.map(([x, z]) => surface(x, z)),
        width: 30,
        startRegionId: 'dream-run-start-mirador',
      },
    ],
    lifts: [
      {
        id: 'dream-chair',
        name: 'SUMMIT EXPRESS',
        type: 'chairlift',
        path: makePath(-195, 40, -4460, 39, 12),
        bottomStation: bottom,
        topStation: top,
        speedMetersPerSecond: 5,
        boardingRegionId: 'dream-boarding',
        exitSpawnId: 'dream-lift-exit',
        seatDropM: 4,
      },
      {
        id: 'dream-chair-2',
        name: 'VILLAGE PLATEAU',
        type: 'chairlift',
        path: makePath(430, -240, -2620, 21, 12),
        bottomStation: bottom2,
        topStation: top2,
        speedMetersPerSecond: 5,
        boardingRegionId: 'dream-boarding-2',
        exitSpawnId: 'dream-lift-exit-2',
        seatDropM: 4,
      },
      {
        id: 'dream-chair-3',
        name: 'PINGUINO EXPRESS',
        type: 'chairlift',
        path: makePath(-420, -440, -3960, 30, 12),
        bottomStation: bottom3,
        topStation: top3,
        speedMetersPerSecond: 5,
        boardingRegionId: 'dream-boarding-3',
        exitSpawnId: 'dream-lift-exit-3',
        seatDropM: 4,
      },
    ],
    regions: [
      // Associação explícita largada → chegadas válidas (P12.1 B): cada linha
      // do DREAM só conclui a corrida no seu próprio gate.
      {
        id: 'dream-run-start',
        kind: 'run-start',
        position: surface(dreamCenterX(-65), -65),
        radius: 29,
        finishRegionIds: ['dream-run-finish'],
      },
      { id: 'dream-run-finish', kind: 'run-finish', position: surface(0, -4400), radius: 38 },
      {
        id: 'dream-run-start-pinguino',
        kind: 'run-start',
        position: surface(-346, -440),
        radius: 30,
        finishRegionIds: ['dream-run-finish-pinguino'],
      },
      {
        id: 'dream-run-finish-pinguino',
        kind: 'run-finish',
        position: surface(-284, -4130),
        radius: 42,
      },
      {
        id: 'dream-run-start-zorros',
        kind: 'run-start',
        position: surface(-556, -540),
        radius: 30,
        finishRegionIds: ['dream-run-finish-zorros'],
      },
      {
        id: 'dream-run-finish-zorros',
        kind: 'run-finish',
        position: surface(-490, -4330),
        radius: 42,
      },
      {
        id: 'dream-run-start-mirador',
        kind: 'run-start',
        position: surface(584, -540),
        radius: 30,
        finishRegionIds: ['dream-run-finish-mirador'],
      },
      {
        id: 'dream-run-finish-mirador',
        kind: 'run-finish',
        position: surface(660, -4020),
        radius: 42,
      },
      { id: 'dream-boarding', kind: 'lift-boarding', position: { ...bottom }, radius: 24 },
      { id: 'dream-boarding-2', kind: 'lift-boarding', position: { ...bottom2 }, radius: 24 },
      { id: 'dream-boarding-3', kind: 'lift-boarding', position: { ...bottom3 }, radius: 24 },
    ],
    signs: [
      { position: surface(-34, -35), yawDeg: 0, label: 'DREAM S', difficulty: 'blue' },
      {
        position: surface(BASE_PAD.xCenter + 80, -4180),
        yawDeg: 0,
        label: 'VILLAGE',
        difficulty: 'blue',
      },
      { position: surface(-380, -425), yawDeg: 0, label: 'PINGUINO-ZORROS', difficulty: 'green' },
      { position: surface(-590, -520), yawDeg: 0, label: 'ZORROS', difficulty: 'green' },
      { position: surface(545, -520), yawDeg: 0, label: 'MIRADOR', difficulty: 'green' },
    ],
  };
}

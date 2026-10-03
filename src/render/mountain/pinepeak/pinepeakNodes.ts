import { hash01 } from '../../../simulation/mountain/pinepeak/noise';
import {
  VILLAGE,
  VILLAGE_ARCH_Z,
  liftById,
  liftLoadingPlan,
  liftStationFrame,
  STATION_QUEUE_FENCES,
  UNLOAD_CHUTE,
  liftUnloadPlan,
  stationToWorld,
  type XZ,
} from '../../../simulation/mountain/pinepeak/pinepeakLayout';
import { CrowdTrack, smoothPath } from './crowdTrack';
import { REACH_STEP_M, type TrafficLayout, type TrafficRoute } from './pinepeakLiftTraffic';
import type { DepartureLayout, DepartureWay } from './pinepeakLiftDepartures';

/**
 * Arrival-area NODES (P22): instead of scattering props across an empty
 * field, every arrival area (the village plaza and each lift base) gets two or
 * three small, dense clusters of life within ~15 m of each other:
 *
 *   - a café terrace  (several café sets + benches + a snowman + skis stuck in
 *                      the snow + a string of lights + a few people),
 *   - a queue         (riders arriving off the piste, shuffling through the
 *                      station's queue maze and boarding the chairs),
 *   - a fire pit      (village only: benches around the fire, people warming
 *                      up, a snowman family).
 *
 * This module is the ONE home of the node centres and of the people who stand
 * in, stroll between and ride into them; the props themselves live in
 * pinepeakAmbientProps (the same spots feed the colliders), the garlands and
 * skis in pinepeakNodeDressing.
 */

export type NodeZone = 'village' | 'summit-express' | 'pine-lift' | 'ridge-lift';

/** A point on a lift's base apron: `along` toward the line, `out` to the
 *  queue side (away from the return rope), both from the loading point. */
export function basePoint(liftId: string, along: number, out: number): XZ {
  const plan = liftLoadingPlan(liftById(liftId));
  return {
    x: plan.load.x + plan.along.x * along + plan.out.x * out,
    z: plan.load.z + plan.along.z * along + plan.out.z * out,
  };
}

/** Unit vector toward a lift base's queue side (away from the return rope). */
export function baseOut(liftId: string): XZ {
  return liftLoadingPlan(liftById(liftId)).out;
}

/** A lift's two path ends (bottom, top): the rope's straight segment, where
 *  its stations stand. (Was re-inlined at every lift-line clearance check.) */
export function liftEndpoints<P>(lift: { readonly path: readonly P[] }): { a: P; b: P } {
  return { a: lift.path[0]!, b: lift.path[lift.path.length - 1]! };
}

/** Yaw that turns a prop's front (glTF +Z) toward a point. */
export function yawToward(x: number, z: number, toX: number, toZ: number): number {
  return Math.atan2(toX - x, toZ - z);
}

// ---------------------------------------------------------------------------
// node centres
// ---------------------------------------------------------------------------

const V = { x: VILLAGE.x, z: VILLAGE.z };

/** Village plaza nodes: the fire pit on the square, a café terrace either side. */
export const VILLAGE_FIRE: XZ = { x: V.x + 1, z: V.z - 2 };
export const VILLAGE_CAFE_EAST: XZ = { x: V.x + 22, z: V.z - 13 };
export const VILLAGE_CAFE_WEST: XZ = { x: V.x - 21, z: V.z - 13 };

/** Where a lift base's café terrace stands (queue-side, a little back). */
export function baseCafeCentre(liftId: string): XZ {
  // Pine Lift's apron is a slope everywhere: the terrace hugs its flattest patch.
  if (liftId === 'pine-lift') return basePoint(liftId, -2, 15);
  if (liftId === 'ridge-lift') return basePoint(liftId, 2, 14);
  return basePoint(liftId, -7, 21);
}

// ---------------------------------------------------------------------------
// people on foot
// ---------------------------------------------------------------------------

/**
 * What someone standing around is up to — it picks their idles:
 *   fire     hands out to the flames, the odd chat;
 *   terrace  talking in a loose group around the tables;
 *   watch    turned to the slope, a hand over the goggles, following riders down.
 */
export type StanderRole = 'fire' | 'terrace' | 'watch' | 'teach' | 'guide';

/** The resort's staff: characters of their own (assets/characters/staff.glb),
 *  not the crowd's rider in another jacket. */
export type StaffLook = 'lia' | 'teo' | 'bento' | 'guide';

/** Someone standing in a node, board planted in the snow beside them. */
export interface Stander {
  x: number;
  z: number;
  yaw: number;
  zone: NodeZone;
  role: StanderRole;
  /** Fixed jacket (index into the crowd rig's materials); default: by place. */
  jacket?: number;
  /** A member of staff: drawn as that character once its model has loaded
   *  (until then, the crowd's rider in the fixed jacket). */
  staff?: StaffLook;
}

/** Someone walking between stops with their board in hand, pausing at each. */
export interface Stroller {
  zone: NodeZone;
  /** Visited in order, then back the same way. */
  stops: XZ[];
  /** Walking speed (m/s). */
  speed: number;
  /** 0..1 offset into the round trip, so strollers are not in step. */
  phase: number;
}

type Blocked = (x: number, z: number) => boolean;

/** Deterministic ring/scatter of standing people around a node. */
function around(
  out: Stander[],
  zone: NodeZone,
  role: StanderRole,
  c: XZ,
  n: number,
  rMin: number,
  rMax: number,
  seed: number,
  blocked: Blocked,
): void {
  for (let i = 0, placed = 0; i < n * 4 && placed < n; i++) {
    const a = ((placed + hash01(seed, i, 71) * 0.9) / n) * Math.PI * 2;
    const r = rMin + Math.sqrt(hash01(seed, i, 73)) * (rMax - rMin);
    const x = c.x + Math.cos(a) * r;
    const z = c.z + Math.sin(a) * r;
    if (blocked(x, z)) continue;
    placed++;
    out.push({
      x,
      z,
      // Mostly turned toward the middle of the node (a fire, a table), with
      // some chatting sideways. Whoever warms up faces the flames squarely.
      yaw: yawToward(x, z, c.x, c.z) + (hash01(seed, i, 79) - 0.5) * (role === 'fire' ? 0.5 : 1.6),
      zone,
      role,
    });
  }
}

/** A few people side by side, turned toward something worth watching. */
function watchers(out: Stander[], zone: NodeZone, spots: readonly XZ[], look: XZ): void {
  spots.forEach((p, i) => {
    out.push({
      x: p.x,
      z: p.z,
      yaw: yawToward(p.x, p.z, look.x, look.z) + (hash01(i, 5, 83) - 0.5) * 0.5,
      zone,
      role: 'watch',
    });
  });
}

/** Everyone who stands around the arrival areas, grouped by node. `blocked`
 *  keeps them off café tables, the fire pit and the snowmen (it is the
 *  ambient props' own footprint test). */
export function nodeStanders(blocked: Blocked): Stander[] {
  const out: Stander[] = [];
  // Village: warming up at the fire, chatting on the two terraces, and a few
  // at the mouth of the finish chute watching who comes down Summit Line.
  around(out, 'village', 'fire', VILLAGE_FIRE, 7, 3.6, 7.5, 3, blocked);
  around(out, 'village', 'terrace', VILLAGE_CAFE_EAST, 5, 2.4, 8.5, 5, blocked);
  around(out, 'village', 'terrace', VILLAGE_CAFE_WEST, 5, 2.4, 8.5, 7, blocked);
  watchers(
    out,
    'village',
    [
      { x: V.x - 15.5, z: V.z + 123 },
      { x: V.x - 13.4, z: V.z + 121.6 },
      { x: V.x + 17.2, z: V.z + 122.4 },
    ],
    { x: V.x - 14, z: V.z + 190 },
  );
  // Summit Express: a terrace beside the queue, two watching the line go up.
  const express = baseCafeCentre('summit-express');
  around(out, 'summit-express', 'terrace', express, 4, 2.4, 7.5, 11, blocked);
  watchers(
    out,
    'summit-express',
    [basePoint('summit-express', 3.5, 13.5), basePoint('summit-express', 5, 15.4)],
    basePoint('summit-express', 60, 4),
  );
  // Pine and Ridge bases: a couple on the terrace each.
  for (const [id, seed] of [
    ['pine-lift', 13],
    ['ridge-lift', 17],
  ] as const) {
    around(out, id, 'terrace', baseCafeCentre(id), 3, 2.4, 7, seed, blocked);
  }
  return out;
}

/** The strollers: between the fire and the terraces, and past the express queue. */
export function nodeStrollers(): Stroller[] {
  const at = (dx: number, dz: number): XZ => ({ x: V.x + dx, z: V.z + dz });
  return [
    // The promenade along the top of the square, clear of the fire ring.
    { zone: 'village', stops: [at(-28, 12), at(4, 10.5), at(30, 9)], speed: 1.05, phase: 0.1 },
    // Round the outside of the east terrace.
    { zone: 'village', stops: [at(36, 8), at(38, -8), at(32, -22)], speed: 0.95, phase: 0.5 },
    // Up and down the west side of the square.
    { zone: 'village', stops: [at(-40, 9), at(-34, -8)], speed: 1.0, phase: 0.8 },
    // Between the express terrace and the pines.
    {
      zone: 'summit-express',
      stops: [
        { x: 133, z: -813 },
        { x: 126, z: -821 },
        { x: 112, z: -822 },
      ],
      speed: 1.0,
      phase: 0.3,
    },
  ];
}

// ---------------------------------------------------------------------------
// riders: arrivals and the lift queue
// ---------------------------------------------------------------------------

/**
 * The way through a base station's queue maze, template frame (x across,
 * +y toward the line; tools/blender/lift_station.py): in at the entry portal,
 * up and down the five switchback channels, through the lane-side turnstile
 * and across the rubber pen to the wait spot beside the loading lane. The
 * first point lies outside the portal, where the approaches arrive. The
 * channel rows and turnstile gaps are the crowd path's own detail; where the
 * path crosses the maze's geometry it reads STATION_QUEUE_FENCES.
 */
export const QUEUE_MAZE: ReadonlyArray<readonly [number, number]> = [
  [-9.4, -9.6],
  [-9.4, -6.8],
  [-5.55, -6.8],
  [-5.55, -5.2],
  [-9.55, -5.2],
  [-9.55, -3.6],
  [-5.55, -3.6],
  [-5.55, -2.0],
  [-9.55, -2.0],
  [-9.55, -0.4],
  [-5.55, -0.4],
  [-5.55, 1.7],
  [-5.775, STATION_QUEUE_FENCES.maze.y1],
  [-5.9, 5.4],
  [-5.6, 6.2],
  [-4.75, 6.2],
];
/** Loading point of the up lane, template frame (lift_station LOAD_Y). */
const LOAD_POINT: readonly [number, number] = [-2.6, 7.7];
/** The approaches line up this far outside the portal before turning in (m). */
const ENTRY_RUN_M = 7;

/** A piste's baked centre line, top to bottom. */
export interface PisteLine {
  id: string;
  centerline: readonly XZ[];
  /** Groomed corridor full width (m). */
  width?: number;
  difficulty?: string;
}

/** Something a rider must keep off: a jump, a box, a fence post (a disc). */
export interface Hazard {
  x: number;
  z: number;
  radius: number;
}

interface ArrivalSpec {
  pisteId: string;
  /** Riders leave the centre line this far before its end (m). */
  leaveM: number;
  /** Half-swing of their turns (m): well inside the groomed corridor. */
  weaveM: number;
  weight: number;
  /** The run-in is a cat-track nobody coasts slower than this on (m/s). */
  glideMs?: number;
  /** Waypoints from the piste to the queue, clear of buildings and props. */
  via: XZ[];
}

interface BaseSpec {
  liftId: NodeZone;
  population: number;
  boardChance: number;
  arrivals: ArrivalSpec[];
}

/** Mouth and exit of the village finish chute (mountainLanguage: the corral
 *  runs 9 m either side of this line): arrivals ride through the arch. */
const CHUTE_X = VILLAGE.x;
/** The finish arch's line — the layout's own anchor (mountainLanguage). */
const CHUTE_ARCH_Z = VILLAGE_ARCH_Z;
/** From the finish arch across the square to the back of the express station. */
const SQUARE_TO_EXPRESS: XZ[] = [
  { x: 54, z: -848 },
  { x: 86, z: -851 },
  { x: 116, z: -846 },
  { x: 137, z: -835 },
];

const BASES: readonly BaseSpec[] = [
  {
    liftId: 'summit-express',
    population: 32,
    boardChance: 0.3,
    arrivals: [
      {
        pisteId: 'summit-line',
        leaveM: 105,
        weaveM: 7,
        weight: 3,
        via: [
          { x: CHUTE_X, z: CHUTE_ARCH_Z + 32 },
          { x: CHUTE_X, z: CHUTE_ARCH_Z - 6 },
          { x: CHUTE_X + 3, z: CHUTE_ARCH_Z - 18 },
          ...SQUARE_TO_EXPRESS,
        ],
      },
      {
        pisteId: 'village-descent',
        leaveM: 45,
        weaveM: 6,
        weight: 2,
        via: [
          { x: 226, z: -872 },
          { x: 198, z: -860 },
          { x: 174, z: -848 },
          { x: 157, z: -836 },
        ],
      },
      {
        // The green run home: a long, gentle cat-track round the top of the
        // square to the lift.
        pisteId: 'lake-route',
        leaveM: 20,
        weaveM: 6,
        weight: 2,
        glideMs: 4.2,
        via: [
          { x: -128, z: -884 },
          { x: -86, z: -878 },
          { x: -44, z: -866 },
          { x: -6, z: -858 },
          { x: 26, z: -852 },
          ...SQUARE_TO_EXPRESS,
        ],
      },
    ],
  },
  {
    liftId: 'pine-lift',
    population: 20,
    boardChance: 0.2,
    arrivals: [
      {
        pisteId: 'pine-traverse',
        leaveM: 8,
        weaveM: 7,
        weight: 1,
        via: [
          { x: -872, z: -276 },
          { x: -884, z: -293 },
          { x: -897, z: -309 },
          { x: -911, z: -317 },
        ],
      },
    ],
  },
  {
    liftId: 'ridge-lift',
    population: 20,
    boardChance: 0.2,
    arrivals: [
      {
        pisteId: 'ridge-run',
        leaveM: 8,
        weaveM: 5.5,
        weight: 1,
        via: [
          // Between the pines below the finish and the terrace, then round
          // the back of the station to the portal.
          { x: 918, z: -221 },
          { x: 934, z: -238 },
          { x: 941, z: -254 },
          { x: 953, z: -267 },
          { x: 967, z: -273 },
          { x: 976, z: -270 },
        ],
      },
    ],
  },
];

/** Who rides what: beginners keep to the green, the park and the steeps draw
 *  the good riders (shares of beginners / intermediates / experts). */
const SKILL_MIX: Record<string, readonly [number, number, number]> = {
  green: [0.62, 0.33, 0.05],
  blue: [0.3, 0.5, 0.2],
  orange: [0.08, 0.47, 0.45],
  red: [0.06, 0.5, 0.44],
  black: [0, 0.3, 0.7],
};
/** What a hazard is built from: the park features and the readable props. */
export interface HazardSources {
  kickers: ReadonlyArray<{
    origin: XZ;
    dirX: number;
    dirZ: number;
    length: number;
    width: number;
    deckLength: number;
    landingLength: number;
  }>;
  jibs: ReadonlyArray<{ a: XZ; b: XZ }>;
  /** mountainLanguage placements (signs, fences, flags, huts…). */
  props: ReadonlyArray<{ kind: string; x: number; z: number }>;
}

/** Radius a rider gives each kind of prop (m); gates and arches are ridden through. */
const PROP_RADIUS: Record<string, number> = {
  sign: 1.5,
  startBoard: 2,
  barrier: 1.6,
  timingHut: 2.5,
  fence: 1.5,
  flag: 1.2,
  snowbank: 2.5,
};

/** Everything standing in or beside the pistes that a rider goes round. */
export function pisteHazards(src: HazardSources): Hazard[] {
  const out: Hazard[] = [];
  for (const k of src.kickers) {
    // The whole jump lane, ramp to the end of the landing, shoulders included.
    const run = k.length + k.deckLength + k.landingLength;
    for (let d = -4; d <= run + 4; d += 3) {
      out.push({ x: k.origin.x + k.dirX * d, z: k.origin.z + k.dirZ * d, radius: k.width / 2 + 3 });
    }
  }
  for (const j of src.jibs) {
    for (let t = 0; t <= 1; t += 0.25) {
      out.push({ x: j.a.x + (j.b.x - j.a.x) * t, z: j.a.z + (j.b.z - j.a.z) * t, radius: 2.2 });
    }
  }
  for (const p of src.props) {
    const radius = PROP_RADIUS[p.kind];
    if (radius !== undefined) out.push({ x: p.x, z: p.z, radius });
  }
  return out;
}

/** Body height over the snow: what stands in it is in a rider's way (m). */
const BODY_M: readonly [number, number] = [0.3, 1.9];
/** Solid geometry is rasterised onto a grid this fine (m)… */
const SOLID_CELL_M = 1;
/** …and only this near a piste's centre line (m). */
const SOLID_NEAR_M = 32;

/**
 * Everything solid beside the pistes, straight from the obstacle collider the
 * player hits (trees, snow guns, signs, gate posts, nets, jumps…): one small
 * disc per grid cell a triangle's edge crosses at body height. The crowd's
 * corridors are cut from this, so whatever the scenery adds, they go round it.
 */
export function solidHazards(
  obstacles: { positions: ArrayLike<number>; indices: ArrayLike<number> },
  groundY: (x: number, z: number) => number,
  pistes: readonly PisteLine[],
): Hazard[] {
  const near = new Set<string>();
  for (const piste of pistes) {
    for (const p of piste.centerline) {
      const cx = Math.floor(p.x / SOLID_NEAR_M);
      const cz = Math.floor(p.z / SOLID_NEAR_M);
      for (let dx = -1; dx <= 1; dx++)
        for (let dz = -1; dz <= 1; dz++) near.add(`${cx + dx},${cz + dz}`);
    }
  }
  const { positions, indices } = obstacles;
  const cells = new Map<string, Hazard>();
  const tri = [0, 0, 0, 0, 0, 0];
  for (let i = 0; i < indices.length; i += 3) {
    let lo = Infinity;
    let hi = -Infinity;
    for (let k = 0; k < 3; k++) {
      const v = indices[i + k]! * 3;
      tri[k * 2] = positions[v]!;
      tri[k * 2 + 1] = positions[v + 2]!;
      lo = Math.min(lo, positions[v + 1]!);
      hi = Math.max(hi, positions[v + 1]!);
    }
    const mx = (tri[0]! + tri[2]! + tri[4]!) / 3;
    const mz = (tri[1]! + tri[3]! + tri[5]!) / 3;
    if (!near.has(`${Math.floor(mx / SOLID_NEAR_M)},${Math.floor(mz / SOLID_NEAR_M)}`)) continue;
    const ground = groundY(mx, mz);
    if (lo > ground + BODY_M[1] || hi < ground + BODY_M[0]) continue;
    for (let k = 0; k < 3; k++) {
      const j = (k + 1) % 3;
      const ax = tri[k * 2]!;
      const az = tri[k * 2 + 1]!;
      const bx = tri[j * 2]!;
      const bz = tri[j * 2 + 1]!;
      const steps = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az) / SOLID_CELL_M));
      for (let t = 0; t <= steps; t++) {
        const x = Math.round((ax + ((bx - ax) * t) / steps) / SOLID_CELL_M) * SOLID_CELL_M;
        const z = Math.round((az + ((bz - az) * t) / steps) / SOLID_CELL_M) * SOLID_CELL_M;
        const key = `${x},${z}`;
        if (!cells.has(key)) cells.set(key, { x, z, radius: SOLID_CELL_M * 0.9 });
      }
    }
  }
  return [...cells.values()];
}

/** Hazards bucketed on a coarse grid: `near(x, z)` lists the ones around a point. */
function hazardIndex(hazards: readonly Hazard[]): (x: number, z: number) => Hazard[] {
  const CELL = 16;
  const grid = new Map<string, Hazard[]>();
  for (const h of hazards) {
    const key = `${Math.floor(h.x / CELL)},${Math.floor(h.z / CELL)}`;
    const list = grid.get(key);
    if (list) list.push(h);
    else grid.set(key, [h]);
  }
  return (x, z) => {
    const cx = Math.floor(x / CELL);
    const cz = Math.floor(z / CELL);
    const out: Hazard[] = [];
    // Two cells either way: wider than any corridor plus the biggest hazard.
    for (let dx = -2; dx <= 2; dx++)
      for (let dz = -2; dz <= 2; dz++) out.push(...(grid.get(`${cx + dx},${cz + dz}`) ?? []));
    // Big things first: the jump decides the side, the fence posts follow it.
    return out.sort((a, b) => b.radius - a.radius);
  };
}

/** A rider keeps this far inside the corridor's edge, and off a hazard (m). */
const EDGE_MARGIN_M = 5;
const HAZARD_MARGIN_M = 1.2;
/** Narrowest lane worth keeping on a hazard's own side of the line (m). */
const MIN_LANE_M = 4;
/** The corridor narrows ahead of a hazard at most this fast (m per m). */
const REACH_SLOPE = 0.3;
/** The first metres of a piste are its start gate: riders drop in below it. */
const DROP_IN_M = 12;

/** Distance along a polyline at each of its points (m). */
function arcLengths(line: readonly XZ[]): number[] {
  const arcs = [0];
  for (let i = 1; i < line.length; i++)
    arcs.push(arcs[i - 1]! + Math.hypot(line[i]!.x - line[i - 1]!.x, line[i]!.z - line[i - 1]!.z));
  return arcs;
}

/** A piste's centre line from `DROP_IN_M` below its start to `leaveM` before its end. */
function pisteRun(line: readonly XZ[], leaveM: number): XZ[] {
  const arcs = arcLengths(line);
  const end = arcs[arcs.length - 1]! - leaveM;
  return line
    .filter((_, i) => arcs[i]! >= DROP_IN_M && arcs[i]! <= end)
    .map(({ x, z }) => ({ x, z }));
}

/**
 * The rideable corridor along a piste track, every `REACH_STEP_M`: the
 * groomed width less a margin, with whatever stands in it cut away. A jump
 * lane takes one side (the through-line is the other); a rope fence on the
 * centre line pushes the corridor off it. `shift` is the corridor's middle
 * (m, + = left of travel), `reach` its half-width.
 */
function corridor(
  track: CrowdTrack,
  length: number,
  halfWidth: number,
  near: (x: number, z: number) => Hazard[],
): { reach: Float32Array; shift: Float32Array } {
  const n = Math.max(2, Math.ceil(length / REACH_STEP_M) + 1);
  const edge = Math.max(1, halfWidth - EDGE_MARGIN_M);
  const lo = new Float32Array(n).fill(-edge);
  const hi = new Float32Array(n).fill(edge);
  const p = { x: 0, z: 0, tx: 0, tz: 1 };
  for (let i = 0; i < n; i++) {
    track.sample(Math.min(length, i * REACH_STEP_M), p);
    for (const h of near(p.x, p.z)) {
      const dx = h.x - p.x;
      const dz = h.z - p.z;
      if (Math.abs(dx * p.tx + dz * p.tz) > h.radius + REACH_STEP_M) continue;
      // Left of travel in XZ (y up): (tz, −tx).
      const side = dx * p.tz - dz * p.tx;
      const below = side - h.radius - HAZARD_MARGIN_M;
      const above = side + h.radius + HAZARD_MARGIN_M;
      if (below <= lo[i]! && above >= hi[i]!) continue;
      if (above <= lo[i]! || below >= hi[i]!) continue;
      // Something left of the line is passed on its right and vice versa (a
      // gate's two barriers leave the lane between them) — unless that would
      // squeeze the corridor shut, as with a rope fence down the middle: then
      // whichever side leaves more room.
      const keepLow = below - lo[i]!;
      const keepHigh = hi[i]! - above;
      const natural = side >= 0 ? keepLow : keepHigh;
      const low = natural >= MIN_LANE_M ? side >= 0 : keepLow >= keepHigh;
      if (low) hi[i] = below;
      else lo[i] = above;
    }
  }
  const step = REACH_SLOPE * REACH_STEP_M;
  for (let i = 1; i < n; i++) {
    lo[i] = Math.max(lo[i]!, lo[i - 1]! - step);
    hi[i] = Math.min(hi[i]!, hi[i - 1]! + step);
  }
  for (let i = n - 2; i >= 0; i--) {
    lo[i] = Math.max(lo[i]!, lo[i + 1]! - step);
    hi[i] = Math.min(hi[i]!, hi[i + 1]! + step);
  }
  const reach = new Float32Array(n);
  const shift = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    reach[i] = Math.max(0, (hi[i]! - lo[i]!) / 2);
    shift[i] = (hi[i]! + lo[i]!) / 2;
  }
  return { reach, shift };
}

/**
 * Lift traffic of every base: the pistes riders come down, how they reach the
 * queue and the maze they shuffle through. `pistes` are the baked centre
 * lines (MountainDefinition), so they ride the real groomed corridor;
 * `hazards` are the jumps, boxes and posts standing in it.
 */
export function nodeTraffic(
  pistes: readonly PisteLine[],
  hazards: readonly Hazard[] = [],
): TrafficLayout[] {
  const layouts: TrafficLayout[] = [];
  const near = hazardIndex(hazards);
  for (const base of BASES) {
    const frame = liftStationFrame(liftById(base.liftId), false);
    const maze = QUEUE_MAZE.map(([bx, by]) => stationToWorld(frame, bx, by));
    const entry = maze[0]!;
    const routes: TrafficRoute[] = [];
    for (const arrival of base.arrivals) {
      const piste = pistes.find((p) => p.id === arrival.pisteId);
      if (!piste) continue;
      const run = pisteRun(piste.centerline, arrival.leaveM);
      if (run.length < 2) continue;
      const pisteTrack = new CrowdTrack(run);
      const rideEnd = pisteTrack.length;
      // Straight into the portal: the last metres run along the maze's axis.
      const lineUp = {
        x: entry.x - frame.ay.x * ENTRY_RUN_M,
        z: entry.z - frame.ay.z * ENTRY_RUN_M,
      };
      const runIn = smoothPath([run[run.length - 1]!, ...arrival.via, lineUp, entry]);
      const route: TrafficRoute = {
        path: [...run, ...runIn.slice(1)],
        rideEnd,
        weaveM: arrival.weaveM,
        weight: arrival.weight,
        pisteId: piste.id,
        ...corridor(pisteTrack, rideEnd, (piste.width ?? 40) / 2, near),
        mix: SKILL_MIX[piste.difficulty ?? 'blue'] ?? SKILL_MIX.blue!,
      };
      if (arrival.glideMs !== undefined) route.glideMs = arrival.glideMs;
      routes.push(route);
    }
    if (routes.length === 0) continue;
    layouts.push({
      liftId: base.liftId,
      routes,
      mazePath: maze,
      load: stationToWorld(frame, LOAD_POINT[0], LOAD_POINT[1]),
      loadAhead: frame.ay,
      // Pen → lane: the pair's far seat is the one away from the queue.
      across: frame.ax,
      population: base.population,
      boardChance: base.boardChance,
    });
  }
  return layouts;
}

// ---------------------------------------------------------------------------
// riders: getting off at the top
// ---------------------------------------------------------------------------

/** Riders stop to strap in this far past the exit, a little off the line (m). */
const STRAP_AHEAD_M = 9;
const STRAP_ASIDE_M = 3;

interface TopSpec {
  liftId: NodeZone;
  ways: Array<{
    /** The piste this way down joins, and whose lift queue its riders end in. */
    pisteId: string;
    toLift: NodeZone;
    weight: number;
    /** Off-piste waypoints from the strap-in area to the piste. */
    via: XZ[];
    /** Metres of piste ridden before the traffic takes over. */
    onPisteM: number;
  }>;
}

const TOPS: readonly TopSpec[] = [
  {
    // Every summit piste starts a few metres from the chute.
    liftId: 'summit-express',
    ways: [
      { pisteId: 'summit-line', toLift: 'summit-express', weight: 3, via: [], onPisteM: 60 },
      { pisteId: 'pine-traverse', toLift: 'pine-lift', weight: 2, via: [], onPisteM: 60 },
      { pisteId: 'ridge-run', toLift: 'ridge-lift', weight: 2, via: [], onPisteM: 60 },
    ],
  },
  {
    // Pine Traverse runs ABOVE this station behind its safety net: the way
    // down drops through the gully and joins the piste below the net's end.
    liftId: 'pine-lift',
    ways: [
      {
        pisteId: 'pine-traverse',
        toLift: 'pine-lift',
        weight: 1,
        via: [
          { x: -470, z: 598 },
          { x: -447, z: 560 },
          // Between the boulder and the net, where the pines leave a lane.
          { x: -452, z: 535 },
          { x: -452, z: 515 },
          { x: -446, z: 503 },
          { x: -444, z: 492 },
          { x: -449, z: 479 },
          // Through the gap in the pines beside the net's lower end.
          { x: -458, z: 466 },
          { x: -458, z: 456 },
          { x: -450, z: 448 },
          { x: -446, z: 440 },
          { x: -445, z: 428 },
          { x: -434, z: 424 },
        ],
        onPisteM: 50,
      },
    ],
  },
  {
    liftId: 'ridge-lift',
    ways: [
      {
        pisteId: 'ridge-run',
        toLift: 'ridge-lift',
        weight: 1,
        via: [{ x: 326.4, z: 561.6 }],
        onPisteM: 50,
      },
    ],
  },
];

/**
 * Top stations: the chute riders leave the chairs by, where they strap in
 * and the ways down from there onto the pistes.
 */
export function nodeDepartures(pistes: readonly PisteLine[]): DepartureLayout[] {
  const layouts: DepartureLayout[] = [];
  for (const top of TOPS) {
    const lift = liftById(top.liftId);
    const frame = liftStationFrame(lift, true);
    const plan = liftUnloadPlan(lift);
    const spread = { x: -plan.heading.z, z: plan.heading.x };
    // Off to the side away from the station, so the way out stays open.
    const station = stationToWorld(frame, 0, 0);
    const away =
      (station.x - plan.exit.x) * spread.x + (station.z - plan.exit.z) * spread.z > 0 ? -1 : 1;
    const strap = {
      x: plan.exit.x + plan.heading.x * STRAP_AHEAD_M + spread.x * away * STRAP_ASIDE_M,
      z: plan.exit.z + plan.heading.z * STRAP_AHEAD_M + spread.z * away * STRAP_ASIDE_M,
    };
    const chute = [...UNLOAD_CHUTE.map(([bx, by]) => stationToWorld(frame, bx, by)), strap];
    const ways: DepartureWay[] = [];
    for (const way of top.ways) {
      const piste = pistes.find((p) => p.id === way.pisteId);
      if (!piste) continue;
      const line = piste.centerline;
      // Joins the centre line at the point nearest the end of the way in,
      // never above the drop-in the traffic's own route starts at.
      const from = way.via[way.via.length - 1] ?? strap;
      const arcs = arcLengths(line);
      let join = 0;
      let best = Infinity;
      for (let i = 0; i < line.length; i++) {
        const d = Math.hypot(line[i]!.x - from.x, line[i]!.z - from.z);
        if (arcs[i]! >= DROP_IN_M + 8 && d < best) {
          best = d;
          join = i;
        }
      }
      const dropIn = arcs.findIndex((a) => a >= DROP_IN_M);
      let end = join;
      while (end < line.length - 1 && arcs[end]! - arcs[join]! < way.onPisteM) end++;
      const onPiste = line.slice(join, end + 1).map((p) => ({ x: p.x, z: p.z }));
      ways.push({
        path: smoothPath([strap, ...way.via, ...onPiste]),
        weight: way.weight,
        join: { liftId: way.toLift, pisteId: way.pisteId, s: arcs[end]! - arcs[dropIn]! },
      });
    }
    if (ways.length === 0) continue;
    layouts.push({ liftId: top.liftId, chutePath: chute, spread, ways, capacity: 8 });
  }
  return layouts;
}

/**
 * The mountain's whole crowd plan as PLAIN DATA: produced once in the bake
 * (worker) alongside the scenery it walks through, and cloned to the main
 * thread. The runtime (planCrowd in pinepeakWorld) only instantiates the
 * live LiftTraffic/LiftDepartures from these layouts — no placement, no
 * hazard rasterisation after the bake.
 */
export interface StaticCrowdPlan {
  standers: readonly Stander[];
  strollers: readonly Stroller[];
  traffic: readonly TrafficLayout[];
  departures: readonly DepartureLayout[];
}

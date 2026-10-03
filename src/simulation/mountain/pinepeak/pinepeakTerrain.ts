import {
  createTerrainGrid,
  terrainHeightAt,
  terrainMeshHeightAt,
  type TerrainGrid,
} from '../TerrainGrid';
import { fbm, mix, noise2, ridged, smoothstep } from './noise';
import {
  ANCHORS,
  CONNECTORS,
  CORE_BOUNDS,
  LAKE,
  LIFTS,
  LAKE_Y,
  PISTES,
  STATION_PAD_BOUNDS,
  SUMMIT_PLAZA,
  SUMMIT_LAUNCH_POINTS,
  SUMMIT_Y,
  VILLAGE,
  liftLoadingPlan,
  liftStationFrame,
  liftUnloadPlan,
  padSignedDistance,
  stationToWorld,
  worldToStation,
  type AnchorId,
  type XZ,
} from './pinepeakLayout';
import {
  FLOW_GRADE_DEG,
  MAX_GRADE_DEG,
  START_KICK_GRADE,
  START_KICK_M,
  SUMMIT_KICK_GRADE,
  SUMMIT_KICK_M,
} from '../../tuning/pisteFlow';
import {
  SAMPLE_STEP_M,
  bermSlopes,
  flowFloorGrade,
  groomedProfile,
  polylineLengthM,
  profileAt,
  sampleCurve,
} from './pinepeakProfiles';

/**
 * PinePeak terrain bake (pure, deterministic): ONE analytic height function
 * describes the whole world — the playable massif, its containment walls and
 * the far low-poly ranges — and the playable core is baked into a 5 m
 * heightfield where the pistes are groomed in (flat cross-section, smooth
 * monotone fall line). Physics, rendering, tree placement and tests all read
 * the same grid.
 */

export const CELL_SIZE_M = 5;

/** Blend from a station pad back to the terrain (m): wide, so it never reads
 *  as a step (the falloff is a smoothstep — flat at both ends). */
const STATION_PAD_FALLOFF_M = 22;
/** How far past the pad edge the groom fades out (m): a soft, wobbling edge. */
const STATION_GROOM_FADE_M = 11;
/** Queue lane at a bottom station: flat approach to the loading gate (m). */
const QUEUE_LANE = { length: 34, halfWidth: 4.5 } as const;
/** Unload ramp: gentle downhill run-out from the top station (m, tan). */
const UNLOAD_RAMP = {
  length: 46,
  halfWidth: 6,
  slope: Math.tan((9 * Math.PI) / 180),
  ease: 2,
} as const;

/** Groomed profile along one piste (world samples every ~4 m). */
export interface PisteProfile {
  id: string;
  /** Samples top → bottom: position (y = groomed surface) + arc length. */
  samples: Array<{ x: number; y: number; z: number; s: number }>;
  halfWidth: number;
}

export interface PinePeakTerrain {
  grid: TerrainGrid;
  /** 0..1 groomed weight per grid point (pistes, cat-tracks, plazas). */
  groom: Float32Array;
  /** Unit fall-line direction of the nearest groomed corridor (corduroy). */
  groomDirX: Float32Array;
  groomDirZ: Float32Array;
  /** Signed lateral offset (m) to that corridor's centre line — the
   *  corduroy stripe phase (see groomPhase comment at the bake). */
  groomPhase: Float32Array;
  /** 0..1 — 1 = keep clear of trees/rocks (corridors + shoulders). */
  clearing: Float32Array;
  anchorY: Record<AnchorId, number>;
  pisteProfiles: PisteProfile[];
  /** Bilinear height over the baked core (clamped at the border). */
  heightAt(x: number, z: number): number;
  /** How much of the surface at (x, z) is pad blend: 1 on a fixedY pad,
   *  fading through its falloff ring to 0 on natural terrain (see padBlend). */
  padBlend(x: number, z: number): number;
  /** 1 where the baked surface is steeper than the analytic terrain ever was
   *  — a gully some stamp carved, not rock (see padGullyMaskAt). */
  padGullyMask(x: number, z: number): number;
  /** The grids `padGullyMask` reads — carried on the struct as plain data so
   *  the worker path can rebuild that function after the structured clone
   *  (`live` is the same buffer as `grid.heights`; see reviveTerrainPads). */
  gullyGrids: GullyGrids;
}

/** Piste travel frame at sample `i`: the sample, the downhill direction and
 *  its right-hand normal (all unit, XZ). */
export interface PisteFrame {
  p: { x: number; y: number; z: number; s: number };
  dirX: number;
  dirZ: number;
  nx: number;
  nz: number;
}

/** Travel frame at sample `i` — direction from the neighbouring samples
 *  (clamped at both ends). The one derivation every placer uses. */
export function pisteFrameAt(profile: PisteProfile, i: number): PisteFrame {
  const s = profile.samples;
  const a = s[Math.max(0, i - 2)]!;
  const b = s[Math.min(s.length - 1, i + 2)]!;
  const len = Math.hypot(b.x - a.x, b.z - a.z) || 1;
  const dirX = (b.x - a.x) / len;
  const dirZ = (b.z - a.z) / len;
  return { p: s[i]!, dirX, dirZ, nx: -dirZ, nz: dirX };
}

// ---------------------------------------------------------------------------
// Analytic base terrain (also used for the far ranges outside the core).
// ---------------------------------------------------------------------------

/** Signed distance (m) outside the playable core box (negative inside). */
export function coreSignedDistance(x: number, z: number): number {
  const dx = Math.max(CORE_BOUNDS.minX - x, x - CORE_BOUNDS.maxX);
  const dz = Math.max(CORE_BOUNDS.minZ - z, z - CORE_BOUNDS.maxZ);
  if (dx > 0 && dz > 0) return Math.hypot(dx, dz);
  return Math.max(dx, dz);
}

/** Main fall-line profile: summit plateau → Base Village. */
function massifProfile(z: number): number {
  const t = Math.min(1, Math.max(0, (z + 950) / 1812));
  return 598 * Math.pow(t, 1.32);
}

/** Playable massif (no walls, no far ranges). */
function massifHeight(x: number, z: number): number {
  let h = massifProfile(z);
  // Peak shape: the summit shoulders fall away east/west near the top.
  h -= 150 * (x / 1100) ** 2 * smoothstep(-500, 900, z);
  // Summit cone.
  const dSummit = Math.hypot(x - SUMMIT_PLAZA.x, z - SUMMIT_PLAZA.z);
  // A true peak (cone), not a broad dome: every summit piste drops away
  // from the plaza lip.
  h += 46 * Math.pow(Math.max(0, 1 - dSummit / 320), 1.6);
  // Forested spurs running down the fall line (pistes sit in the gullies).
  const spurs = ridged(x / 300, z / 820, 3, 19) - 0.42;
  h += spurs * 60 * smoothstep(-760, -300, z) * (1 - smoothstep(700, 900, z));
  // Rolling snow + mounds.
  h += fbm(x / 260, z / 260, 4, 11) * 12;
  h += fbm(x / 90, z / 90, 2, 17) * 2.2;
  // Rocky crests at altitude.
  h += (ridged(x / 330, z / 330, 4, 23) - 0.35) * 70 * smoothstep(400, 580, h);
  return h;
}

/** Warped distance to the core rim (negative inside): no straight walls. */
function rimDistance(x: number, z: number): number {
  return coreSignedDistance(x, z) + 130 + fbm(x / 700, z / 700, 3, 29) * 150;
}

/** Surrounding ranges: a ring of peaks hugging the rim, higher far away. */
function rangeHeight(x: number, z: number, rim: number): number {
  const r = ridged(x / 1700, z / 1700, 3, 41);
  const r2 = ridged(x / 650, z / 650, 2, 43);
  // South opens into a valley before the distant southern range rises.
  const south = smoothstep(-900, -1500, z);
  const ringStart = mix(-150, 2200, south);
  const lift = smoothstep(ringStart - 450, ringStart + 550, rim);
  const valley = 10 + fbm(x / 1800, z / 1800, 3, 47) * 40;
  // Rim peaks stay modest; the tall ranges stand kilometres away.
  const far = smoothstep(800, 4000, rim);
  const peaks = 240 + (380 + 480 * far) * Math.pow(r, 1.7) + 110 * r2;
  return valley + peaks * lift;
}

/** Whole-world analytic height: massif inside, ranges rising beyond the rim. */
export function baseHeight(x: number, z: number): number {
  const rim = rimDistance(x, z);
  const w = smoothstep(-300, 300, rim);
  const inner = w < 1 ? massifHeight(x, z) : 0;
  // The encircling ranges always stand above the massif they border (the
  // cirque behind the summit, the walls beside the pistes): the resort is
  // a bowl, never a plateau with an edge to ride off.
  const outer = w > 0 ? Math.max(rangeHeight(x, z, rim), inner + 80, massifProfile(z) + 95) : 0;
  // South of the village the valley closes with rolling forested hills
  // (irregular in height and reach — never a straight dam).
  const hillEdge = -1070 + fbm(x / 260, 5, 2, 53) * 70;
  const hillHeight = 75 + fbm(x / 210, 9, 3, 59) * 45 + ridged(x / 330, z / 330, 2, 61) * 25;
  const southHills = hillHeight * smoothstep(hillEdge, hillEdge - 190, z);
  const h = mix(inner, outer, w) + southHills;
  // Sides and north: the last stretch before the heightfield edge always
  // climbs above the massif line (the south is closed by the hills above).
  const wall = massifProfile(z) + 95;
  const edgeD = coreSignedDistance(x, z) + fbm(x / 280, z / 280, 2, 67) * 70;
  const edge = smoothstep(-230, -25, edgeD) * smoothstep(-1000, -850, z);
  return h < wall ? mix(h, wall, edge) : h;
}

// ---------------------------------------------------------------------------
// Bake
// ---------------------------------------------------------------------------

const SHOULDER_M = 46;
/** Piste weight above which a cat-track starts giving way to the piste (1 =
 *  the piste's own surface; lower = further out on its shoulder). */
const TRACK_YIELDS_FROM = 0.7;

interface Corridor {
  pisteIndex: number; // −1 = connector
  samples: XZ[];
  profile: Float64Array;
  halfWidth: number;
  /** Cross-slope per sample (+ = left edge higher): berms on the bends. */
  bank?: Float64Array;
}

export function bakePinePeakTerrain(cellSize = CELL_SIZE_M): PinePeakTerrain {
  const cols = Math.floor((CORE_BOUNDS.maxX - CORE_BOUNDS.minX) / cellSize) + 1;
  const rows = Math.floor((CORE_BOUNDS.maxZ - CORE_BOUNDS.minZ) / cellSize) + 1;
  const grid = createTerrainGrid(cols, rows, cellSize, CORE_BOUNDS.minX, CORE_BOUNDS.minZ);
  const count = cols * rows;
  const h = grid.heights;

  for (let row = 0; row < rows; row++) {
    const z = CORE_BOUNDS.minZ + row * cellSize;
    for (let col = 0; col < cols; col++) {
      h[row * cols + col] = baseHeight(CORE_BOUNDS.minX + col * cellSize, z);
    }
  }
  // Snapshot of the analytic terrain, before any stamp moves it: padGullyMask
  // reads the slope excess (stamped − natural) off these two grids. `live` is
  // the same buffer the stamps below mutate, so it always reflects the final
  // surface. Owned by THIS bake (returned as the padGullyMask field) — never
  // a module global, so a second bake in the same process stays correct.
  const gullies = {
    live: h,
    natural: h.slice(),
    cols,
    rows,
    cellSize,
    originX: CORE_BOUNDS.minX,
    originZ: CORE_BOUNDS.minZ,
  };

  const sample = (x: number, z: number): number => terrainHeightAt(grid, x, z);

  // --- anchors: flat pads (plazas, stations) ---
  const anchorY = {} as Record<AnchorId, number>;
  for (const anchor of ANCHORS) {
    let y = anchor.fixedY;
    if (y === null) {
      let sum = 0;
      let n = 0;
      for (let a = 0; a < 12; a++) {
        const ang = (a / 12) * Math.PI * 2;
        sum += sample(
          anchor.x + Math.cos(ang) * anchor.radius * 0.7,
          anchor.z + Math.sin(ang) * anchor.radius * 0.7,
        );
        n++;
      }
      y = sum / n;
    }
    anchorY[anchor.id] = y;
  }
  for (const anchor of ANCHORS) {
    const falloff = anchor.falloff ?? 45;
    stampDisc(grid, anchor.x, anchor.z, anchor.radius, anchor.radius + falloff, anchorY[anchor.id]);
  }

  // --- groomed corridors ---
  const corridors: Corridor[] = [];
  const pisteProfiles: PisteProfile[] = [];
  PISTES.forEach((piste, index) => {
    const samples = sampleCurve(piste.points, SAMPLE_STEP_M);
    const maxGrade = Math.tan((MAX_GRADE_DEG[piste.difficulty] * Math.PI) / 180);
    // Start on the pad's own (falloff) surface where the piste leaves it —
    // pinning to the plaza CENTER height would flatten the first 50 m.
    const startY = Math.min(anchorY[piste.from], sample(samples[0]!.x, samples[0]!.z));
    const endY = anchorY[piste.to];
    const flowGrade = flowFloorGrade(
      startY,
      endY,
      polylineLengthM(samples),
      Math.tan((FLOW_GRADE_DEG[piste.difficulty] * Math.PI) / 180),
    );
    const summit = piste.from === 'summit';
    const profile = groomedProfile(samples, sample, startY, endY, maxGrade, {
      kick: summit
        ? { grade: SUMMIT_KICK_GRADE, metres: SUMMIT_KICK_M }
        : { grade: START_KICK_GRADE, metres: START_KICK_M },
      minGrade: flowGrade,
    });
    corridors.push({
      pisteIndex: index,
      samples,
      profile,
      halfWidth: piste.width / 2,
      bank: bermSlopes(samples),
    });
    let s = 0;
    pisteProfiles.push({
      id: piste.id,
      halfWidth: piste.width / 2,
      samples: samples.map((p, i) => {
        if (i > 0) s += Math.hypot(p.x - samples[i - 1]!.x, p.z - samples[i - 1]!.z);
        return { x: p.x, y: profile[i]!, z: p.z, s };
      }),
    });
  });
  for (const connector of CONNECTORS) {
    const samples = sampleCurve(connector.points, SAMPLE_STEP_M);
    // The cat-track lands ON the piste: pin its end to the groomed height.
    const end = samples[samples.length - 1]!;
    let endY = sample(end.x, end.z);
    let bestD = Infinity;
    for (const c of corridors) {
      c.samples.forEach((p, i) => {
        const d = Math.hypot(p.x - end.x, p.z - end.z);
        if (d < bestD) {
          bestD = d;
          endY = profileAt(c.samples, c.profile, i, end.x, end.z);
        }
      });
    }
    // A track must keep the rider moving all the way: the valley it follows
    // may drop at once and then run flat, so its floor is a share of its own
    // mean grade (as the pistes' is).
    const startY = anchorY[connector.from];
    const maxGrade = Math.tan(0.35);
    const minGrade = flowFloorGrade(startY, endY, polylineLengthM(samples), maxGrade);
    const profile = groomedProfile(samples, sample, startY, endY, maxGrade, { minGrade });
    corridors.push({ pisteIndex: -1, samples, profile, halfWidth: connector.width / 2 });
  }

  const sumWT = new Float64Array(count);
  const sumW = new Float64Array(count);
  const maxW = new Float32Array(count);
  const groom = new Float32Array(count);
  const groomDirX = new Float32Array(count);
  const groomDirZ = new Float32Array(count).fill(-1);
  /** Signed lateral distance (m) to the winning corridor's centre line: the
   *  corduroy stripe phase, baked per vertex so the shader never anchors it
   *  to the world origin (there the interpolated direction's rotation slides
   *  the phase by whole stripes and chevrons the pattern). */
  const groomPhase = new Float32Array(count);
  const clearing = new Float32Array(count);
  const bestD = new Float32Array(count);
  const bestIdx = new Int32Array(count);

  for (const corridor of corridors) {
    bestD.fill(Number.POSITIVE_INFINITY);
    const reach = corridor.halfWidth + SHOULDER_M;
    const rCells = Math.ceil(reach / cellSize);
    corridor.samples.forEach((p, i) => {
      const c0 = Math.round((p.x - grid.originX) / cellSize);
      const r0 = Math.round((p.z - grid.originZ) / cellSize);
      for (let r = Math.max(0, r0 - rCells); r <= Math.min(rows - 1, r0 + rCells); r++) {
        const wz = grid.originZ + r * cellSize - p.z;
        for (let c = Math.max(0, c0 - rCells); c <= Math.min(cols - 1, c0 + rCells); c++) {
          const wx = grid.originX + c * cellSize - p.x;
          const d = Math.hypot(wx, wz);
          const k = r * cols + c;
          if (d < bestD[k]!) {
            bestD[k] = d;
            bestIdx[k] = i;
          }
        }
      }
    });
    const n = corridor.samples.length;
    for (let k = 0; k < count; k++) {
      const d = bestD[k]!;
      if (d > reach) continue;
      const i = bestIdx[k]!;
      // Pistes stamp first. A cat-track yields to a piste's own surface, but
      // not to its shoulder: beside a piste the track keeps its own level
      // (a shoulder that outweighed it pulled the track up to the piste,
      // and whatever neither owned showed through as a trench across it).
      const isTrack = corridor.pisteIndex < 0;
      const yieldTo = isTrack ? 1 - smoothstep(TRACK_YIELDS_FROM, 1, maxW[k]!) : 1;
      const w = (1 - smoothstep(corridor.halfWidth, reach, d)) * yieldTo;
      if (w <= 0) continue;
      const cx = grid.originX + (k % cols) * cellSize;
      const cz = grid.originZ + Math.floor(k / cols) * cellSize;
      let target = profileAt(corridor.samples, corridor.profile, i, cx, cz);
      if (corridor.bank) {
        // Berm: lateral offset (+ = left of travel) × cross-slope, faded to
        // nothing across the shoulder so the bank never walls the forest.
        const a = corridor.samples[Math.max(0, i - 1)]!;
        const b = corridor.samples[Math.min(n - 1, i + 1)]!;
        const len = Math.hypot(b.x - a.x, b.z - a.z) || 1;
        const lateral =
          ((cx - corridor.samples[i]!.x) * (b.z - a.z) -
            (cz - corridor.samples[i]!.z) * (b.x - a.x)) /
          len;
        const inside = 1 - smoothstep(corridor.halfWidth * 0.8, corridor.halfWidth + 8, d);
        target += corridor.bank[i]! * lateral * inside;
      }
      if (isTrack) {
        // The track takes its share of the cell from the shoulder under it,
        // and the two together own what either did (maxW: the rest stays
        // natural terrain).
        const keep = 1 - w;
        sumWT[k] = sumWT[k]! * keep + w * target;
        sumW[k] = sumW[k]! * keep + w;
        maxW[k] = Math.min(1, maxW[k]! * keep + w);
      } else {
        sumWT[k] = sumWT[k]! + w * target;
        sumW[k] = sumW[k]! + w;
        if (w > maxW[k]!) maxW[k] = w;
      }
      const g = 1 - smoothstep(corridor.halfWidth - 1, corridor.halfWidth + 5, d);
      if (g > groom[k]!) {
        groom[k] = g;
        const a = corridor.samples[Math.max(0, i - 2)]!;
        const b = corridor.samples[Math.min(n - 1, i + 2)]!;
        const s = corridor.samples[i]!;
        const len = Math.hypot(b.x - a.x, b.z - a.z) || 1;
        groomDirX[k] = (b.x - a.x) / len;
        groomDirZ[k] = (b.z - a.z) / len;
        // Signed lateral offset from the corridor's centre line at the
        // winning sample — the stripe phase itself (see groomPhase).
        groomPhase[k] = ((cx - s.x) * (b.z - a.z) - (cz - s.z) * (b.x - a.x)) / len;
        if (corridor.pisteIndex >= 0 && g > 0.5) grid.groomed[k] = corridor.pisteIndex + 1;
      }
      const clear = 1 - smoothstep(corridor.halfWidth + 5, corridor.halfWidth + 12, d);
      if (clear > clearing[k]!) clearing[k] = clear;
    }
  }
  for (let k = 0; k < count; k++) {
    if (sumW[k]! > 0) h[k] = mix(h[k]!, sumWT[k]! / sumW[k]!, maxW[k]!);
  }

  // --- plazas are groomed too; the lake is flat ice ---
  for (let row = 0; row < rows; row++) {
    const z = grid.originZ + row * cellSize;
    for (let col = 0; col < cols; col++) {
      const x = grid.originX + col * cellSize;
      const k = row * cols + col;
      for (const anchor of ANCHORS) {
        const d = Math.hypot(x - anchor.x, z - anchor.z);
        const g = 1 - smoothstep(anchor.radius - 4, anchor.radius + 6, d);
        if (g > groom[k]!) groom[k] = g;
        const clear = 1 - smoothstep(anchor.radius + 8, anchor.radius + 22, d);
        if (clear > clearing[k]!) clearing[k] = clear;
      }
      const e = Math.hypot((x - LAKE.x) / LAKE.rx, (z - LAKE.z) / LAKE.rz);
      if (e < 1.5) {
        h[k] = mix(h[k]!, LAKE_Y, 1 - smoothstep(0.92, 1.45, e));
        const clear = 1 - smoothstep(1.02, 1.18, e);
        if (clear > clearing[k]!) clearing[k] = clear;
      }
      const dv = Math.hypot(x - VILLAGE.x, z - VILLAGE.z);
      const clearV = 1 - smoothstep(VILLAGE.radius + 30, VILLAGE.radius + 60, dv);
      if (clearV > clearing[k]!) clearing[k] = clearV;
    }
  }

  // A dedicated summit launch lane, above the blended three-piste junction.
  // Overlapping shoulders used to flatten the opening. Station pads and
  // unload ramps stamp afterward so their level surfaces stay authoritative.
  let launchArc = 0;
  const launchCurve = sampleCurve(SUMMIT_LAUNCH_POINTS, SAMPLE_STEP_M);
  const launchSamples = launchCurve.map((point, i) => {
    if (i > 0)
      launchArc += Math.hypot(point.x - launchCurve[i - 1]!.x, point.z - launchCurve[i - 1]!.z);
    return { ...point, s: launchArc };
  });
  for (let r = 0; r < rows; r++) {
    const z = grid.originZ + r * cellSize;
    if (z < launchSamples[0]!.z - 100 || z > launchSamples[0]!.z + 20) continue;
    for (let c = 0; c < cols; c++) {
      const x = grid.originX + c * cellSize;
      let distance = Infinity,
        along = 0;
      for (let i = 1; i < launchSamples.length && launchSamples[i - 1]!.s < 85; i++) {
        const a = launchSamples[i - 1]!,
          b = launchSamples[i]!;
        const dx = b.x - a.x,
          dz = b.z - a.z;
        const t = Math.max(0, Math.min(1, ((x - a.x) * dx + (z - a.z) * dz) / (dx * dx + dz * dz)));
        const d = Math.hypot(x - a.x - t * dx, z - a.z - t * dz);
        if (d < distance) {
          distance = d;
          along = mix(a.s, b.s, t);
        }
      }
      const weight =
        (1 - smoothstep(7, 16, distance)) * (1 - smoothstep(launchArc - 18, launchArc, along));
      if (weight <= 0) continue;
      const k = r * cols + c;
      h[k] = mix(h[k]!, SUMMIT_Y + 4 - SUMMIT_KICK_GRADE * along, weight);
      groom[k] = Math.max(groom[k]!, weight);
      clearing[k] = Math.max(clearing[k]!, weight);
      if (weight > 0.5) grid.groomed[k] = 1;
    }
  }

  // --- lift terminals: a flat, groomed, tree-free pad under each footprint.
  // Last, so neither a corridor ending on a plaza nor the natural slope tilts
  // the station (its apron is a slab, not a retaining wall). The pad takes the
  // mean height it replaces, which keeps the cut and fill balanced. The groom
  // follows the station's own frame (a rounded rectangle with a wobbling
  // edge), never a disc, and its corduroy runs along the line.
  const cellX = (c: number): number => grid.originX + c * cellSize;
  const cellZ = (r: number): number => grid.originZ + r * cellSize;
  /** Visits the cells of an oriented strip: `t` along, `w` across (m). */
  const forStrip = (
    sx: number,
    sz: number,
    dx: number,
    dz: number,
    length: number,
    reach: number,
    visit: (k: number, t: number, w: number) => void,
  ): void => {
    const ex = sx + dx * length;
    const ez = sz + dz * length;
    const c0 = Math.max(0, Math.floor((Math.min(sx, ex) - reach - grid.originX) / cellSize));
    const c1 = Math.min(cols - 1, Math.ceil((Math.max(sx, ex) + reach - grid.originX) / cellSize));
    const r0 = Math.max(0, Math.floor((Math.min(sz, ez) - reach - grid.originZ) / cellSize));
    const r1 = Math.min(rows - 1, Math.ceil((Math.max(sz, ez) + reach - grid.originZ) / cellSize));
    for (let r = r0; r <= r1; r++) {
      for (let c = c0; c <= c1; c++) {
        const px = cellX(c) - sx;
        const pz = cellZ(r) - sz;
        visit(r * cols + c, px * dx + pz * dz, -px * dz + pz * dx);
      }
    }
  };
  const groomTo = (k: number, g: number, dx: number, dz: number, phase: number): void => {
    if (g > groom[k]!) {
      groom[k] = g;
      groomDirX[k] = dx;
      groomDirZ[k] = dz;
      groomPhase[k] = phase;
    }
  };
  for (const lift of LIFTS) {
    for (const isTop of [false, true]) {
      const frame = liftStationFrame(lift, isTop);
      const pad = STATION_PAD_BOUNDS[isTop ? 'top' : 'base'];
      // The pad takes the mean height under its inner area.
      let sum = 0;
      let n = 0;
      for (const fx of [-0.7, 0, 0.7]) {
        for (const fy of [-0.7, 0, 0.7]) {
          const p = stationToWorld(
            frame,
            (pad.x0 + pad.x1) / 2 + (fx * (pad.x1 - pad.x0)) / 2,
            (pad.y0 + pad.y1) / 2 + (fy * (pad.y1 - pad.y0)) / 2,
          );
          sum += sample(p.x, p.z);
          n++;
        }
      }
      const padY = sum / n;
      const reach = Math.hypot(pad.x1 - pad.x0, pad.y1 - pad.y0) / 2 + STATION_PAD_FALLOFF_M;
      // Cells around the pad, by their signed distance to its rounded
      // rectangle: flat inside, smoothstep falloff outside.
      forStrip(
        frame.origin.x - frame.ay.x * reach,
        frame.origin.z - frame.ay.z * reach,
        frame.ay.x,
        frame.ay.z,
        reach * 2,
        reach,
        (k) => {
          const x = cellX(k % cols);
          const z = cellZ(Math.floor(k / cols));
          const local = worldToStation(frame, x, z);
          const sd = padSignedDistance(pad, local.x, local.y);
          h[k] = mix(h[k]!, padY, 1 - smoothstep(3, STATION_PAD_FALLOFF_M, sd));
          // Groom: the pad and a soft, wobbling margin, corduroy along the line.
          const wobble = noise2(x * 0.06, z * 0.06, 41) * 7;
          groomTo(
            k,
            1 - smoothstep(-2, STATION_GROOM_FADE_M + wobble, sd),
            frame.ay.x,
            frame.ay.z,
            local.y,
          );
          const clear = 1 - smoothstep(4, 14, sd);
          if (clear > clearing[k]!) clearing[k] = clear;
        },
      );
    }

    // Queue lane: level and groomed from the bottom loading gate out across
    // the apron, easing into the natural slope.
    const load = liftLoadingPlan(lift);
    const queueY = sample(load.load.x, load.load.z);
    forStrip(
      load.load.x,
      load.load.z,
      load.out.x,
      load.out.z,
      QUEUE_LANE.length,
      QUEUE_LANE.halfWidth + 4,
      (k, t, w) => {
        if (t < -6 || t > QUEUE_LANE.length) return;
        const lateral =
          1 - smoothstep(QUEUE_LANE.halfWidth - 2, QUEUE_LANE.halfWidth + 3, Math.abs(w));
        const end = 1 - smoothstep(QUEUE_LANE.length * 0.4, QUEUE_LANE.length, t);
        const wgt = lateral * end;
        if (wgt <= 0) return;
        h[k] = mix(h[k]!, queueY, wgt);
        groomTo(
          k,
          lateral * (1 - smoothstep(QUEUE_LANE.length * 0.6, QUEUE_LANE.length, t)),
          load.out.x,
          load.out.z,
          w,
        );
        clearing[k] = Math.max(clearing[k]!, lateral);
      },
    );

    // Unload ramp: from the arriving lane, down and away toward the cat-track.
    const un = liftUnloadPlan(lift);
    const rampY = sample(un.unload.x, un.unload.z);
    const { length, halfWidth, slope, ease } = UNLOAD_RAMP;
    forStrip(
      un.rampStart.x,
      un.rampStart.z,
      un.heading.x,
      un.heading.z,
      length,
      halfWidth + 4,
      (k, t, w) => {
        if (t < 0 || t > length) return;
        const lateral = 1 - smoothstep(halfWidth - 2, halfWidth + 4, Math.abs(w));
        const end = 1 - smoothstep(length * 0.55, length, t);
        const wgt = lateral * end;
        if (wgt <= 0) return;
        // Eased start (flat on the apron), then a steady grade.
        const drop = t < ease ? (slope * t * t) / (2 * ease) : slope * (t - ease / 2);
        h[k] = mix(h[k]!, rampY - drop, wgt);
        groomTo(
          k,
          lateral * (1 - smoothstep(length * 0.7, length, t)),
          un.heading.x,
          un.heading.z,
          w,
        );
        clearing[k] = Math.max(clearing[k]!, lateral);
      },
    );
  }

  return {
    grid,
    groom,
    groomDirX,
    groomDirZ,
    groomPhase,
    clearing,
    anchorY,
    pisteProfiles,
    heightAt: (x, z) => terrainMeshHeightAt(grid, x, z),
    padBlend,
    padGullyMask: (x, z) => padGullyMaskAt(gullies, x, z),
    gullyGrids: gullies,
  };
}

/** Flattens a disc to `y`, blending back to the terrain by `outer`. */
function stampDisc(
  grid: TerrainGrid,
  cx: number,
  cz: number,
  inner: number,
  outer: number,
  y: number,
): void {
  const { cols, rows, cellSize } = grid;
  const c0 = Math.max(0, Math.floor((cx - outer - grid.originX) / cellSize));
  const c1 = Math.min(cols - 1, Math.ceil((cx + outer - grid.originX) / cellSize));
  const r0 = Math.max(0, Math.floor((cz - outer - grid.originZ) / cellSize));
  const r1 = Math.min(rows - 1, Math.ceil((cz + outer - grid.originZ) / cellSize));
  for (let r = r0; r <= r1; r++) {
    for (let c = c0; c <= c1; c++) {
      const d = Math.hypot(grid.originX + c * cellSize - cx, grid.originZ + r * cellSize - cz);
      const w = 1 - smoothstep(inner, outer, d);
      const k = r * cols + c;
      grid.heights[k] = mix(grid.heights[k]!, y, w);
    }
  }
}

/**
 * How much of the surface at (x, z) is pad blend: 1 on a fixedY pad, fading
 * through its falloff ring to 0 on natural terrain — the same weights
 * stampDisc stamps the heights with. Steep faces inside this mask are the
 * platforms' artificial gullies, not rock (the render side paints rock only
 * where this is 0). Exposed as the baked terrain's `padBlend` field.
 */
function padBlend(x: number, z: number): number {
  let blend = 0;
  for (const anchor of ANCHORS) {
    if (anchor.fixedY === null) continue;
    const falloff = anchor.falloff ?? 45;
    const d = Math.hypot(x - anchor.x, z - anchor.z);
    blend = Math.max(blend, 1 - smoothstep(anchor.radius, anchor.radius + falloff, d));
  }
  return blend;
}

/** The live (stamped) grid next to the pre-stamp analytic snapshot a bake
 *  keeps for padGullyMaskAt — owned per bake, never a module global. */
export interface GullyGrids {
  live: Float32Array;
  natural: Float32Array;
  cols: number;
  rows: number;
  cellSize: number;
  originX: number;
  originZ: number;
}

const slopeDegAt = (
  heights: Float32Array,
  cols: number,
  rows: number,
  cellSize: number,
  c: number,
  r: number,
): number => {
  const at = (cc: number, rr: number): number =>
    heights[Math.min(rows - 1, Math.max(0, rr)) * cols + Math.min(cols - 1, Math.max(0, cc))]!;
  const dx = (at(c + 1, r) - at(c - 1, r)) / (2 * cellSize);
  const dz = (at(c, r + 1) - at(c, r - 1)) / (2 * cellSize);
  return (Math.acos(1 / Math.hypot(dx, 1, dz)) * 180) / Math.PI;
};

/**
 * 1 where the baked surface is steeper than the analytic terrain ever was —
 * a gully some stamp carved (pad falloff, lift pedestal, piste cut) — fading
 * to 0 where today's slope is the natural one and rock tint is legitimate.
 * Reads the excess in degrees between the baked grid and the pre-stamp
 * snapshot taken in bakePinePeakTerrain (same stencil as the render mesh).
 * Exposed as the baked terrain's `padGullyMask` field.
 */
function padGullyMaskAt(gullies: GullyGrids, x: number, z: number): number {
  const { live, natural, cols, rows, cellSize, originX, originZ } = gullies;
  const c = Math.round((x - originX) / cellSize);
  const r = Math.round((z - originZ) / cellSize);
  if (c < 1 || r < 1 || c >= cols - 1 || r >= rows - 1) return 0;
  const excess =
    slopeDegAt(live, cols, rows, cellSize, c, r) - slopeDegAt(natural, cols, rows, cellSize, c, r);
  return smoothstep(4, 10, excess);
}

/** Rebuilds the pad functions over a transferred struct — the worker path
 *  clones the bake as plain data and restores the closures on arrival (the
 *  same trick the bake worker uses for `heightAt`). */
export function reviveTerrainPads(terrain: PinePeakTerrain): void {
  terrain.padBlend = padBlend;
  terrain.padGullyMask = (x, z) => padGullyMaskAt(terrain.gullyGrids, x, z);
}

import type { MountainDefinition } from './MountainDefinition';

/**
 * Resort connectivity (P12.2 Fase B): the resort must work as ONE navigation
 * circuit — every piste start must be reachable again after its finish via
 * drained descents + skateable traverses + lifts, WITHOUT climbing.
 *
 * Pure geometric graph over the MountainDefinition semantics; the terrain
 * surface is injected as a height sampler so the same module validates the
 * procedural fixture and the Blender-authored GLB. Gameplay rules never
 * depend on this module — it is the acceptance surface for world topology
 * (tests + authoring), not a runtime system.
 */

export type TerrainSampler = (x: number, z: number) => number;

export interface ConnectivityOptions {
  /** Ground height at (x, z); NaN outside the playable surface. */
  sampler: TerrainSampler;
  /** A skate-only leg never sustains more uphill than this (degrees over a
   *  60 m window). Default 4°. */
  maxSustainedUphillDeg?: number;
  /** A leg that DESCENDS overall may carry momentum over short walls up to
   *  this sustained grade (lane channels sit above their flanks — crossing
   *  between lanes rides a 10-15° wall with speed). Default 15°. */
  maxCarriedUphillDeg?: number;
  /** Path sampling step in metres. Default 12 m. */
  sampleStep?: number;
}

export type EdgeKind = 'run' | 'traverse' | 'lift';

export interface GraphEdge {
  from: string;
  to: string;
  kind: EdgeKind;
  /** Piste ridden (run), lift used (lift). */
  via?: string;
  lengthM: number;
  /** Worst sustained uphill grade along the sampled profile (degrees). */
  maxUphillDeg: number;
  /** Positive = the leg descends on average. */
  avgGradeDeg: number;
}

export interface ResortGraph {
  nodes: string[];
  edges: GraphEdge[];
}

export interface PisteCircuit {
  pisteId: string;
  ok: boolean;
  hops: GraphEdge[];
  problem?: string;
}

const DEFAULT_UPHILL = 4;
const DEFAULT_CARRIED = 15;
const DEFAULT_STEP = 12;
const UPHILL_WINDOW_M = 60;

/**
 * Traverse acceptance: skate-only on flats, or carried momentum over short
 * walls when the leg descends overall (net descent is mandatory either way —
 * no leg of the resort may end higher than it starts).
 */
function traverseAccepts(profile: Profile, skateDeg: number, carriedDeg: number): boolean {
  if (profile.netRiseM >= -0.5) return profile.maxUphillDeg <= skateDeg;
  return profile.maxUphillDeg <= carriedDeg;
}

interface Profile {
  lengthM: number;
  maxUphillDeg: number;
  /** Positive = net descent (end lower than start). */
  netRiseM: number;
}

function analyzeElevationProfile(ys: number[], length: number): Profile {
  if (ys.some((y) => !Number.isFinite(y))) {
    return { lengthM: length, maxUphillDeg: Infinity, netRiseM: Infinity };
  }
  // Sustained uphill over a sliding window (rise / horizontal distance).
  let maxUphill = 0;
  for (let i = 0; i < ys.length; i++) {
    let rise = 0;
    for (let j = i + 1; j < ys.length; j++) {
      rise = Math.max(rise, ys[j]! - ys[i]!);
      const run = ((j - i) / (ys.length - 1)) * length;
      if (run >= UPHILL_WINDOW_M) {
        maxUphill = Math.max(maxUphill, Math.atan2(rise, run));
        break;
      }
    }
  }
  return {
    lengthM: length,
    maxUphillDeg: maxUphill * (180 / Math.PI),
    netRiseM: ys[ys.length - 1]! - ys[0]!,
  };
}

function sampleStraight(
  sampler: TerrainSampler,
  a: { x: number; z: number },
  b: { x: number; z: number },
  step: number,
): Profile {
  const length = Math.hypot(b.x - a.x, b.z - a.z);
  const steps = Math.max(2, Math.round(length / step));
  const ys: number[] = [];
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    ys.push(sampler(a.x + (b.x - a.x) * t, a.z + (b.z - a.z) * t));
  }
  return analyzeElevationProfile(ys, length);
}

/** Samples along a polyline — the path a rider actually follows. */
function sampleAlongPolyline(
  sampler: TerrainSampler,
  points: ReadonlyArray<{ x: number; z: number }>,
  step: number,
): Profile {
  let length = 0;
  for (let i = 0; i < points.length - 1; i++) {
    length += Math.hypot(points[i + 1]!.x - points[i]!.x, points[i + 1]!.z - points[i]!.z);
  }
  const steps = Math.max(2, Math.round(length / step));
  const ys: number[] = [];
  for (let i = 0; i <= steps; i++) {
    const target = (i / steps) * length;
    let acc = 0;
    for (let k = 0; k < points.length - 1; k++) {
      const seg = Math.hypot(points[k + 1]!.x - points[k]!.x, points[k + 1]!.z - points[k]!.z);
      if (acc + seg >= target || k === points.length - 2) {
        const t = seg <= 1e-9 ? 0 : (target - acc) / seg;
        ys.push(
          sampler(
            points[k]!.x + (points[k + 1]!.x - points[k]!.x) * t,
            points[k]!.z + (points[k + 1]!.z - points[k]!.z) * t,
          ),
        );
        break;
      }
      acc += seg;
    }
  }
  return analyzeElevationProfile(ys, length);
}

function regionById(def: MountainDefinition, id: string) {
  return def.regions.find((region) => region.id === id) ?? null;
}

/**
 * Builds the directed resort graph. An edge exists only when the sampled
 * terrain profile honors the locomotion contract of its kind:
 *   run       — the piste centerline from start gate to finish (may pitch).
 *   traverse  — straight-line leg (skate limit: no sustained uphill).
 *   lift      — mechanical, always granted (boarding → exit spawn).
 * Start→start traverses model riding from one gate to another down shared
 * slopes (e.g. the Pinguino start flows into the Zorros start).
 */
export function buildResortGraph(
  def: MountainDefinition,
  options: ConnectivityOptions,
): ResortGraph {
  const uphill = options.maxSustainedUphillDeg ?? DEFAULT_UPHILL;
  const carried = options.maxCarriedUphillDeg ?? DEFAULT_CARRIED;
  const step = options.sampleStep ?? DEFAULT_STEP;
  const sampler = options.sampler;
  const edges: GraphEdge[] = [];

  const push = (edge: GraphEdge): void => {
    if (!edges.some((e) => e.from === edge.from && e.to === edge.to && e.kind === edge.kind)) {
      edges.push(edge);
    }
  };

  const connect = (
    fromId: string,
    toId: string,
    kind: EdgeKind,
    a: { x: number; z: number },
    b: { x: number; z: number },
    via?: string,
  ): void => {
    const profile = sampleStraight(sampler, a, b, step);
    if (!Number.isFinite(profile.maxUphillDeg)) return; // surface missing along leg
    if (!traverseAccepts(profile, uphill, carried)) return;
    push({
      from: fromId,
      to: toId,
      kind,
      via,
      lengthM: profile.lengthM,
      maxUphillDeg: profile.maxUphillDeg,
      avgGradeDeg: Math.atan2(-profile.netRiseM, Math.max(profile.lengthM, 1)) * (180 / Math.PI),
    });
  };

  // --- run legs: along the draining piste's centerline --------------------
  for (const region of def.regions) {
    if (region.kind !== 'run-start') continue;
    for (const finishId of region.finishRegionIds) {
      const finish = regionById(def, finishId);
      if (!finish || finish.kind !== 'run-finish') continue;
      const draining = def.pistes.filter((piste) => {
        if (piste.startRegionId !== region.id) return false;
        const tail = piste.centerline[piste.centerline.length - 1]!;
        return (
          Math.hypot(tail.x - finish.position.x, tail.z - finish.position.z) <= finish.radius + 160
        );
      });
      for (const piste of draining) {
        const profile = sampleAlongPolyline(sampler, piste.centerline, step);
        if (!Number.isFinite(profile.maxUphillDeg)) continue;
        // A piste descent may pitch hard; the gate is only that riding the
        // lane never requires sustained UPHILL beyond the skate limit.
        if (profile.maxUphillDeg > uphill) continue;
        push({
          from: region.id,
          to: finishId,
          kind: 'run',
          via: piste.id,
          lengthM: profile.lengthM,
          maxUphillDeg: profile.maxUphillDeg,
          avgGradeDeg:
            Math.atan2(-profile.netRiseM, Math.max(profile.lengthM, 1)) * (180 / Math.PI),
        });
      }
    }
  }

  // --- traverse legs: finish → boarding, exit → start, start → start ------
  const starts = def.regions.filter((r) => r.kind === 'run-start');
  for (const finish of def.regions.filter((r) => r.kind === 'run-finish')) {
    for (const boarding of def.regions.filter((r) => r.kind === 'lift-boarding')) {
      connect(finish.id, boarding.id, 'traverse', finish.position, boarding.position);
    }
  }
  for (const spawn of def.spawnPoints) {
    for (const start of starts) {
      connect(spawn.id, start.id, 'traverse', spawn.position, start.position);
    }
  }
  for (const a of starts) {
    for (const b of starts) {
      if (a.id === b.id) continue;
      connect(a.id, b.id, 'traverse', a.position, b.position);
    }
  }

  // --- lift legs: boarding → exit spawn ------------------------------------
  for (const lift of def.lifts) {
    const exit = def.spawnPoints.find((s) => s.id === lift.exitSpawnId);
    const boarding = regionById(def, lift.boardingRegionId);
    if (!exit || !boarding) continue;
    push({
      from: boarding.id,
      to: exit.id,
      kind: 'lift',
      via: lift.id,
      lengthM: Math.hypot(
        exit.position.x - boarding.position.x,
        exit.position.z - boarding.position.z,
      ),
      maxUphillDeg: 0,
      avgGradeDeg: 0,
    });
  }

  return { nodes: [...new Set(edges.flatMap((e) => [e.from, e.to]))], edges };
}

/**
 * Full navigation circuit for one piste:
 *   start → [run] → finish → [traverse]+ → boarding → [lift] → exit → [traverse]+ → start
 * The return and drain legs are BFS paths over traverse edges (riding from a
 * gate to the next down a shared slope counts). `liftId` pins the return
 * lift; `graph` may be injected prebuilt (surface sampling is expensive).
 */
export function pisteCircuit(
  def: MountainDefinition,
  options: ConnectivityOptions,
  pisteId: string,
  liftId?: string,
  graph?: ResortGraph,
): PisteCircuit {
  const g = graph ?? buildResortGraph(def, options);
  const piste = def.pistes.find((p) => p.id === pisteId);
  if (!piste) return { pisteId, ok: false, hops: [], problem: 'piste ausente' };
  const startId = piste.startRegionId;
  const runHops = g.edges.filter((e) => e.kind === 'run' && e.from === startId);
  if (runHops.length === 0) {
    return { pisteId, ok: false, hops: [], problem: `sem descida válida saindo de ${startId}` };
  }

  /** BFS over traverse edges; returns the hop list or null. */
  const traversePath = (fromId: string, toId: string, maxHops: number): GraphEdge[] | null => {
    if (fromId === toId) return [];
    const queue: Array<{ id: string; path: GraphEdge[] }> = [{ id: fromId, path: [] }];
    while (queue.length > 0) {
      const current = queue.shift()!;
      if (current.path.length >= maxHops) continue;
      for (const edge of g.edges) {
        if (edge.kind !== 'traverse' || edge.from !== current.id) continue;
        if (edge.to === toId) return [...current.path, edge];
        if (current.path.some((h) => h.from === edge.to)) continue;
        queue.push({ id: edge.to, path: [...current.path, edge] });
      }
    }
    return null;
  };

  const lifts = liftId ? def.lifts.filter((l) => l.id === liftId) : def.lifts;
  for (const run of runHops) {
    for (const lift of lifts) {
      const exitEdge = g.edges.find(
        (e) => e.kind === 'lift' && e.via === lift.id && e.from === lift.boardingRegionId,
      );
      if (!exitEdge) continue;
      for (const toBoarding of g.edges) {
        if (
          toBoarding.kind !== 'traverse' ||
          toBoarding.from !== run.to ||
          toBoarding.to !== lift.boardingRegionId
        )
          continue;
        const back = traversePath(exitEdge.to, startId, 4);
        if (back) return { pisteId, ok: true, hops: [run, toBoarding, exitEdge, ...back] };
      }
    }
  }
  return {
    pisteId,
    ok: false,
    hops: [],
    problem: 'sem circuito start→finish→boarding→lift→exit→start',
  };
}

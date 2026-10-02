import { describe, expect, it } from 'vitest';
import { buildPinePeakMountain } from '../src/simulation/mountain/pinepeak/pinepeakMountain';
import { placePinePeakScenery } from '../src/render/mountain/pinepeak/pinepeakWorld';
import { ambientBlocksStanding } from '../src/render/mountain/pinepeak/pinepeakAmbientProps';
import { placeMountainLanguage } from '../src/render/mountain/pinepeak/mountainLanguage';
import {
  nodeDepartures,
  nodeStanders,
  nodeStrollers,
  nodeTraffic,
  pisteHazards,
  solidHazards,
} from '../src/render/mountain/pinepeak/pinepeakNodes';
import { CrowdTrack, type TrackSample } from '../src/render/mountain/pinepeak/crowdTrack';
import {
  LiftTraffic,
  compileTrafficLayout,
  routeReach,
  routeShift,
  type CompiledLayout,
} from '../src/render/mountain/pinepeak/pinepeakLiftTraffic';
import { LiftDepartures } from '../src/render/mountain/pinepeak/pinepeakLiftDepartures';
import { mountCrowd } from '../src/render/mountain/pinepeak/pinepeakWorld';

/**
 * The crowd is hand-routed set dressing that MOVES: every path a figure
 * takes is asserted against the solid world (the same obstacle trimesh the
 * player collides with) and the readable props, rather than eyeballed.
 */

let built: ReturnType<typeof buildPinePeakMountain> | null = null;
const mountainOf = (): ReturnType<typeof buildPinePeakMountain> =>
  (built ??= buildPinePeakMountain());
let placed: ReturnType<typeof placePinePeakScenery> | null = null;
const sceneryOf = (): ReturnType<typeof placePinePeakScenery> =>
  (placed ??= placePinePeakScenery(mountainOf()));
/** Generous: the placement bake competes with the rest of the suite. */
const SLOW_MS = 60_000;

/** Distance from a point to a segment, in the XZ plane. */
function segmentDistance(
  px: number,
  pz: number,
  ax: number,
  az: number,
  bx: number,
  bz: number,
): number {
  const dx = bx - ax;
  const dz = bz - az;
  const len2 = dx * dx + dz * dz;
  const t = len2 > 0 ? Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / len2)) : 0;
  return Math.hypot(px - ax - dx * t, pz - az - dz * t);
}

/** Is (px, pz) inside the triangle's footprint? */
function insideTriangle(px: number, pz: number, t: readonly number[]): boolean {
  const side = (i: number, j: number): number =>
    (t[j * 2]! - t[i * 2]!) * (pz - t[i * 2 + 1]!) -
    (t[j * 2 + 1]! - t[i * 2 + 1]!) * (px - t[i * 2]!);
  const a = side(0, 1);
  const b = side(1, 2);
  const c = side(2, 0);
  return (a >= 0 && b >= 0 && c >= 0) || (a <= 0 && b <= 0 && c <= 0);
}

/**
 * Footprints of everything solid at body height (0.3–1.9 m over the snow),
 * bucketed on a grid: `clearance(x, z)` is the distance to the nearest one.
 */
function solidWorld(): (x: number, z: number) => number {
  const { positions, indices } = sceneryOf().obstacles;
  const heightAt = mountainOf().terrain.heightAt;
  const CELL = 6;
  const REACH = 3;
  const cells = new Map<string, number[][]>();
  for (let i = 0; i < indices.length; i += 3) {
    const tri: number[] = [];
    let lo = Infinity;
    let hi = -Infinity;
    for (let k = 0; k < 3; k++) {
      const v = indices[i + k]! * 3;
      tri.push(positions[v]!, positions[v + 2]!);
      lo = Math.min(lo, positions[v + 1]!);
      hi = Math.max(hi, positions[v + 1]!);
    }
    const cx = (tri[0]! + tri[2]! + tri[4]!) / 3;
    const cz = (tri[1]! + tri[3]! + tri[5]!) / 3;
    const ground = heightAt(cx, cz);
    if (lo > ground + 1.9 || hi < ground + 0.3) continue;
    const x0 = Math.floor((Math.min(tri[0]!, tri[2]!, tri[4]!) - REACH) / CELL);
    const x1 = Math.floor((Math.max(tri[0]!, tri[2]!, tri[4]!) + REACH) / CELL);
    const z0 = Math.floor((Math.min(tri[1]!, tri[3]!, tri[5]!) - REACH) / CELL);
    const z1 = Math.floor((Math.max(tri[1]!, tri[3]!, tri[5]!) + REACH) / CELL);
    for (let gx = x0; gx <= x1; gx++) {
      for (let gz = z0; gz <= z1; gz++) {
        const key = `${gx},${gz}`;
        let list = cells.get(key);
        if (!list) cells.set(key, (list = []));
        list.push(tri);
      }
    }
  }
  return (x, z) => {
    let best: number = REACH;
    for (const t of cells.get(`${Math.floor(x / CELL)},${Math.floor(z / CELL)}`) ?? []) {
      if (insideTriangle(x, z, t)) return 0;
      for (let k = 0; k < 3; k++) {
        const j = (k + 1) % 3;
        best = Math.min(
          best,
          segmentDistance(x, z, t[k * 2]!, t[k * 2 + 1]!, t[j * 2]!, t[j * 2 + 1]!),
        );
      }
    }
    return best;
  };
}

let world: ((x: number, z: number) => number) | null = null;
const clearance = (x: number, z: number): number => (world ??= solidWorld())(x, z);

/** Every `stepM` along a track. */
function* along(track: CrowdTrack, stepM = 0.5): Generator<TrackSample & { s: number }> {
  const sample = { x: 0, z: 0, tx: 0, tz: 0 };
  for (let s = 0; s <= track.length; s += stepM) yield { ...track.sample(s, sample), s };
}

describe('PinePeak crowd', () => {
  it('the baked crowd plan is plain data the worker can clone to the main thread', () => {
    const plan = sceneryOf().crowd;
    const t0 = performance.now();
    const cloned = structuredClone(plan);
    const cloneMs = performance.now() - t0;
    expect(cloned.standers.length).toBe(plan.standers.length);
    expect(cloned.strollers.length).toBe(plan.strollers.length);
    expect(cloned.traffic.map((l) => l.liftId)).toEqual(plan.traffic.map((l) => l.liftId));
    expect(cloned.departures.length).toBe(plan.departures.length);
    // Layouts carry waypoints and corridor profiles — no CrowdTrack instances
    // (their methods would not survive the clone).
    expect(plan.traffic.every((l) => Array.isArray(l.mazePath))).toBe(true);
    expect(plan.traffic.every((l) => l.routes.every((r) => Array.isArray(r.path)))).toBe(true);
    expect(plan.departures.every((d) => Array.isArray(d.chutePath))).toBe(true);
    // And the runtime mounts from them without re-running any placement.
    const t1 = performance.now();
    const mounted = mountCrowd(plan);
    const mountMs = performance.now() - t1;
    expect(mounted.traffic.length).toBe(plan.traffic.length);
    expect(mounted.departures.length).toBe(plan.departures.length);
    expect(mounted.traffic.every((t) => t.riders.length > 0)).toBe(true);
    console.log(
      `[crowd bake] clone ${cloneMs.toFixed(1)} ms · mount ${mountMs.toFixed(1)} ms · ` +
        `${plan.traffic.length} bases, ${plan.departures.length} tops`,
    );
  });
  const hazards = (): ReturnType<typeof pisteHazards> => [
    ...pisteHazards({
      kickers: mountainOf().definition.kickers ?? [],
      jibs: mountainOf().definition.jibs ?? [],
      props: placeMountainLanguage(mountainOf()),
    }),
    ...solidHazards(
      sceneryOf().obstacles,
      mountainOf().terrain.heightAt,
      mountainOf().definition.pistes,
    ),
  ];
  let layouts: ReturnType<typeof nodeTraffic> | null = null;
  const traffic = (): ReturnType<typeof nodeTraffic> =>
    (layouts ??= nodeTraffic(mountainOf().definition.pistes, hazards()));
  let compiledLayouts: CompiledLayout[] | null = null;
  /** The same layouts with their CrowdTracks compiled (what reads tracks uses). */
  const compiled = (): CompiledLayout[] =>
    (compiledLayouts ??= traffic().map(compileTrafficLayout));

  it('every lift base has arrivals, a maze and a loading point', () => {
    const layouts = compiled();
    expect(layouts.map((l) => l.liftId).sort()).toEqual(
      mountainOf()
        .definition.lifts.map((l) => l.id)
        .sort(),
    );
    for (const layout of layouts) {
      const lift = mountainOf().definition.lifts.find((l) => l.id === layout.liftId)!;
      expect(layout.routes.length).toBeGreaterThan(0);
      // The loading point IS the lift's lower cable end.
      expect(
        Math.hypot(layout.load.x - lift.path[0]!.x, layout.load.z - lift.path[0]!.z),
      ).toBeLessThan(0.05);
      // The queue fits in the maze.
      expect(layout.maze.length).toBeGreaterThan(9 * 1.95);
      for (const route of layout.routes) {
        expect(route.rideEnd).toBeGreaterThan(700);
        // Room to coast and skate between the piste and the portal.
        expect(route.track.length - route.rideEnd).toBeGreaterThan(40);
      }
    }
  });

  it(
    'the arrivals ride and skate clear of everything solid',
    () => {
      for (const layout of compiled()) {
        for (const route of layout.routes) {
          for (const p of along(route.track)) {
            // Turns and dodges swing up to the corridor's reach either side.
            const reach = routeReach(route, p.s);
            const mid = routeShift(route, p.s);
            for (const side of reach > 0 ? [mid - reach, mid, mid + reach] : [mid]) {
              const x = p.x + p.tz * side;
              const z = p.z - p.tx * side;
              expect(
                clearance(x, z),
                `${layout.liftId} route at ${x.toFixed(1)}, ${z.toFixed(1)} (s ${p.s.toFixed(0)})`,
              ).toBeGreaterThan(1);
            }
          }
        }
      }
    },
    SLOW_MS,
  );

  it(
    'the arrivals stay on the groomed corridor while they carve',
    () => {
      const { grid } = mountainOf().terrain;
      for (const layout of compiled()) {
        for (const route of layout.routes) {
          for (const p of along(route.track, 4)) {
            if (p.s > route.rideEnd - 30) break;
            const reach = routeReach(route, p.s);
            const mid = routeShift(route, p.s);
            for (const side of [mid - reach, mid + reach]) {
              const c = Math.round((p.x + p.tz * side - grid.originX) / grid.cellSize);
              const r = Math.round((p.z - p.tx * side - grid.originZ) / grid.cellSize);
              expect(grid.groomed[r * grid.cols + c], `${layout.liftId} s ${p.s}`).toBeGreaterThan(
                0,
              );
            }
          }
        }
      }
    },
    SLOW_MS,
  );

  it(
    'the arrivals pass through the gates and clear of the signs',
    () => {
      const props = placeMountainLanguage(mountainOf());
      // Riders go THROUGH arches and gates and between the corral barriers.
      const posts = props.filter((p) => p.kind !== 'finishArch' && p.kind !== 'startGate');
      for (const layout of compiled()) {
        for (const route of layout.routes) {
          for (const p of along(route.track, 1)) {
            const reach = routeReach(route, p.s);
            const mid = routeShift(route, p.s);
            for (const prop of posts) {
              const d = Math.hypot(prop.x - (p.x + p.tz * mid), prop.z - (p.z - p.tx * mid));
              expect(d, `${layout.liftId} vs ${prop.kind} at ${prop.x}, ${prop.z}`).toBeGreaterThan(
                reach + 1,
              );
            }
          }
          // Gates span the lane: whoever crosses one does so near its middle.
          for (const gate of props.filter(
            (p) => p.kind === 'finishArch' || p.kind === 'startGate',
          )) {
            let nearest = Infinity;
            for (const p of along(route.track, 1)) {
              nearest = Math.min(nearest, Math.hypot(gate.x - p.x, gate.z - p.z));
            }
            expect(
              nearest < 2.5 || nearest > 12,
              `${layout.liftId} vs gate ${gate.x}, ${gate.z}`,
            ).toBe(true);
          }
        }
      }
    },
    SLOW_MS,
  );

  it(
    'the queue maze keeps off the station columns and cabin',
    () => {
      for (const layout of compiled()) {
        for (const p of along(layout.maze, 0.25)) {
          expect(clearance(p.x, p.z), `${layout.liftId} maze s ${p.s}`).toBeGreaterThan(0.55);
        }
        expect(clearance(layout.load.x, layout.load.z)).toBeGreaterThan(1);
      }
    },
    SLOW_MS,
  );

  it(
    'every piste keeps a rideable line past its jumps and boxes',
    () => {
      for (const layout of compiled()) {
        for (const route of layout.routes) {
          let narrowest = Infinity;
          for (let s = 0; s < route.rideEnd - 40; s += 4)
            narrowest = Math.min(narrowest, routeReach(route, s));
          // Room for a turn (and a dodge) even beside a kicker.
          expect(narrowest, `${layout.liftId} ${route.pisteId}`).toBeGreaterThan(1);
        }
      }
    },
    SLOW_MS,
  );

  it(
    'riders get off at the top, clear of the station, and join a piste',
    () => {
      const tops = nodeDepartures(mountainOf().definition.pistes).map((t) => ({
        ...t,
        chute: new CrowdTrack(t.chutePath),
        ways: t.ways.map((w) => ({ ...w, track: new CrowdTrack(w.path) })),
      }));
      expect(tops.map((t) => t.liftId).sort()).toEqual(
        traffic()
          .map((l) => l.liftId)
          .sort(),
      );
      for (const top of tops) {
        const lift = mountainOf().definition.lifts.find((l) => l.id === top.liftId)!;
        const unload = lift.path[lift.path.length - 1]!;
        const first = top.chute.sample(0, { x: 0, z: 0, tx: 0, tz: 0 });
        expect(Math.hypot(first.x - unload.x, first.z - unload.z)).toBeLessThan(0.05);
        for (const p of along(top.chute, 0.25))
          expect(clearance(p.x, p.z), `${top.liftId} chute s ${p.s}`).toBeGreaterThan(0.5);
        for (const way of top.ways) {
          for (const p of along(way.track))
            expect(
              clearance(p.x, p.z),
              `${top.liftId} way at ${p.x.toFixed(0)}, ${p.z.toFixed(0)}`,
            ).toBeGreaterThan(1.5);
          // The hand-over lands on the traffic's own route, where the way ends.
          const lane = compiled().find((l) => l.liftId === way.join!.liftId)!;
          const route = lane.routes.find((r) => r.pisteId === way.join!.pisteId)!;
          const on = route.track.sample(way.join!.s, { x: 0, z: 0, tx: 0, tz: 0 });
          const end = way.track.sample(way.track.length, { x: 0, z: 0, tx: 0, tz: 0 });
          expect(
            Math.hypot(on.x - end.x, on.z - end.z),
            `${top.liftId} → ${route.pisteId}`,
          ).toBeLessThan(1);
          // And it is downhill all the way: nobody rides up to a piste.
          const h = mountainOf().terrain.heightAt;
          expect(h(end.x, end.z)).toBeLessThan(h(first.x, first.z));
        }
        const sim = new LiftDepartures(top, 3);
        const rider = sim.release(1, 0)!;
        let handed = false;
        for (let t = 0; t < 120 && !handed; t += 1 / 30)
          handed = sim.step(1 / 30, { unseen: () => false }).includes(rider);
        expect(handed, top.liftId).toBe(true);
      }
    },
    SLOW_MS,
  );

  it(
    'people stand and stroll on open ground',
    () => {
      for (const p of nodeStanders(ambientBlocksStanding)) {
        expect(clearance(p.x, p.z), `${p.role} at ${p.x}, ${p.z}`).toBeGreaterThan(0.6);
        expect(ambientBlocksStanding(p.x, p.z)).toBe(false);
      }
      for (const stroller of nodeStrollers()) {
        for (const p of along(new CrowdTrack(stroller.stops)))
          expect(clearance(p.x, p.z), `stroller at ${p.x}, ${p.z}`).toBeGreaterThan(0.7);
      }
    },
    SLOW_MS,
  );

  it(
    'the traffic runs on the real layouts: riders arrive, queue and board',
    () => {
      for (const layout of traffic()) {
        const sim = new LiftTraffic(layout, 5);
        let boarded = 0;
        let sinceChair = 0;
        for (let t = 0; t < 600; t += 1 / 30) {
          sinceChair += 1 / 30;
          const chairAtLoad = sinceChair >= 5;
          if (chairAtLoad) sinceChair = 0;
          boarded += sim.step(1 / 30, { chairAtLoad, hold: false, canSpawn: () => true }).length;
        }
        // Ten minutes: the line kept moving and never drained or overflowed.
        expect(boarded, layout.liftId).toBeGreaterThan(20);
        const queue = sim.queue().length;
        expect(queue, layout.liftId).toBeGreaterThanOrEqual(2);
      }
    },
    SLOW_MS,
  );
});

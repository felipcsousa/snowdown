import {
  placeGuide,
  placeHelipad,
  type Helipad,
  placeInstructors,
  placeLodgeDoor,
  type InstructorSpot,
} from './pinepeakInstructors';
import type {
  JibDefinition,
  LiftDefinition,
  MountainDefinition,
  PisteDefinition,
  RegionDefinition,
  SignDefinition,
  SpawnPointDefinition,
} from '../MountainDefinition';
import { towerIndicesAlong } from '../LiftPath';
import type { Vec3 } from '../../state/Vec3';
import { bakePinePeakTerrain, type PinePeakTerrain, type PisteProfile } from './pinepeakTerrain';
import { sampleCurve } from './pinepeakProfiles';
import {
  ANCHORS,
  CONNECTORS,
  LIFTS,
  VILLAGE,
  SUMMIT_LAUNCH_POINTS,
  liftPriorityLane,
  liftUnloadVia,
  liftUnloadPlan,
  type LiftExitChoiceLayout,
  type LiftLayout,
  type XZ,
} from './pinepeakLayout';
import { byId, PISTE_CATALOG } from './pisteCatalog';

// Compat re-export: the retry identity is minted in pisteCatalog now.
export { retrySpawnId } from './pisteCatalog';
import {
  placeKickers,
  placeJibs,
  placeSafetyNets,
  placeTokens,
  type Kicker,
  type SafetyNet,
  type Token,
} from './pinepeakFeatures';

/**
 * PinePeak MountainDefinition (the semantic layer every system consumes):
 * pistes from the groomed profiles, lifts whose cable is computed over the
 * baked terrain (towers + clearance), and the start → finish graph of the
 * trail map:
 *
 *   Summit ── Summit Line (red) ─────────────────────────▶ Village
 *          ├─ Pine Traverse (blue) ─▶ Pine base ─ Lake Route (green) ─▶ Village
 *          └─ Ridge Run (black) ──▶ Ridge base ─ Village Descent (orange) ─▶ Village
 *   Village ─ Summit Express ─▶ Summit · Pine base ─ Pine Lift ─▶ Pine top
 *   Ridge base ─ Ridge Lift ─▶ Ridge top
 */

export const PINEPEAK_IDS = {
  spawnSummit: 'spawn-summit',
  finishVillage: 'finish-village',
  finishPineBase: 'finish-pine-base',
  finishRidgeBase: 'finish-ridge-base',
} as const;

/** Chair hanger geometry offset: seat just below the rider's hips. */
export const CHAIR_SEAT_OFFSET_Y = -0.45;
const SEAT_DROP_M = CHAIR_SEAT_OFFSET_Y + 2.25;
const LIFT_SAMPLE_M = 14;
const TOWER_CLEARANCE_M = 11;
const MIN_SEAT_CLEARANCE_M = 3.5;

export interface PinePeakMountain {
  definition: MountainDefinition;
  terrain: PinePeakTerrain;
  kickers: Kicker[];
  jibs: JibDefinition[];
  tokens: Token[];
  nets: SafetyNet[];
  /** Where the instructors wait to teach. */
  instructors: InstructorSpot[];
  /** The lodge's door: where the rider ends the day. */
  lodgeDoor: Vec3;
  /** Where the heliski guide stands. */
  guide: Vec3;
  /** Where the heliski helicopter is parked (next to the guide). */
  helipad: Helipad;
}

function yawToward(from: XZ, to: XZ): number {
  // 0° faces −Z; velocity = (sin yaw, −cos yaw).
  return (Math.atan2(to.x - from.x, -(to.z - from.z)) * 180) / Math.PI;
}

function sampleAt(profile: PisteProfile, s: number): PisteProfile['samples'][number] {
  const samples = profile.samples;
  for (const p of samples) if (p.s >= s) return p;
  return samples[samples.length - 1]!;
}

/** The lift's side exits, on the snow: release pose and where it leads. */
function exitChoices(
  layout: LiftLayout,
  heightAt: (x: number, z: number) => number,
): LiftDefinition['exitChoices'] {
  const choices = layout.exit.choices;
  if (!choices) return undefined;
  const choice = (c: LiftExitChoiceLayout | undefined) => {
    const name = byId(c?.pisteId ?? '')?.name;
    if (!c || !name) return undefined;
    return {
      position: { x: c.release.x, y: heightAt(c.release.x, c.release.z) + 1.1, z: c.release.z },
      yawDeg: yawToward(c.release, c.toward),
      via: c.via,
      label: name,
    };
  };
  return { left: choice(choices.left), right: choice(choices.right) };
}

/** Cable polyline over the terrain: towers every ~110 m, chord clearance. */
export function computeLiftPath(
  layout: LiftLayout,
  heightAt: (x: number, z: number) => number,
): Vec3[] {
  const a = layout.bottomStation;
  const b = layout.topStation;
  const length = Math.hypot(b.x - a.x, b.z - a.z);
  const segments = Math.max(2, Math.round(length / LIFT_SAMPLE_M));
  const count = segments + 1;
  const ground: number[] = [];
  const xs: number[] = [];
  const zs: number[] = [];
  for (let i = 0; i < count; i++) {
    const t = i / segments;
    xs.push(a.x + (b.x - a.x) * t);
    zs.push(a.z + (b.z - a.z) * t);
    ground.push(heightAt(xs[i]!, zs[i]!));
  }
  // Knots: stations (seat at rider height) + towers.
  const knots = [0, ...towerIndicesAlong(count), count - 1];
  const knotY = new Map<number, number>();
  knotY.set(0, ground[0]! + 1 + SEAT_DROP_M);
  knotY.set(count - 1, ground[count - 1]! + 1 + SEAT_DROP_M);
  for (const k of knots.slice(1, -1)) {
    // The first tower out of each station stays low (gentle climb-out).
    const edge = k <= 1 || k >= count - 2;
    knotY.set(k, ground[k]! + (edge ? 6 : TOWER_CLEARANCE_M));
  }
  const y = new Array<number>(count).fill(0);
  for (let pass = 0; pass < 8; pass++) {
    let raised = false;
    for (let j = 0; j < knots.length - 1; j++) {
      const k0 = knots[j]!;
      const k1 = knots[j + 1]!;
      const y0 = knotY.get(k0)!;
      const y1 = knotY.get(k1)!;
      let worst = 0;
      for (let i = k0; i <= k1; i++) {
        const t = k1 === k0 ? 0 : (i - k0) / (k1 - k0);
        y[i] = y0 + (y1 - y0) * t;
        // Station knots are exempt: the rider boards/leaves at ground level.
        if (i === 0 || i === count - 1 || (i > 0 && i < 2) || i > count - 3) continue;
        const seatClear = y[i]! - SEAT_DROP_M - ground[i]!;
        worst = Math.max(worst, MIN_SEAT_CLEARANCE_M - seatClear);
      }
      if (worst > 0) {
        raised = true;
        if (k0 !== 0) knotY.set(k0, y0 + worst);
        if (k1 !== count - 1) knotY.set(k1, y1 + worst);
      }
    }
    if (!raised) break;
  }
  return xs.map((x, i) => ({ x, y: y[i]!, z: zs[i]! }));
}

export function buildPinePeakMountain(
  terrain: PinePeakTerrain = bakePinePeakTerrain(),
): PinePeakMountain {
  const heightAt = terrain.heightAt;
  const profiles = new Map(terrain.pisteProfiles.map((p) => [p.id, p] as const));
  const anchor = (id: string) => ANCHORS.find((a) => a.id === id)!;

  const regions: RegionDefinition[] = [];
  const spawnPoints: SpawnPointDefinition[] = [];
  const pistes: PisteDefinition[] = [];
  const signs: SignDefinition[] = [];

  // --- finishes ---
  regions.push({
    id: PINEPEAK_IDS.finishVillage,
    kind: 'run-finish',
    position: { x: VILLAGE.x, y: terrain.anchorY.village, z: VILLAGE.z + 40 },
    radius: VILLAGE.radius + 20,
  });
  for (const [id, anchorId] of [
    [PINEPEAK_IDS.finishPineBase, 'pine-base'],
    [PINEPEAK_IDS.finishRidgeBase, 'ridge-base'],
  ] as const) {
    const a = anchor(anchorId);
    // The finish must fire where the groomed run ENDS: a piste can stop on
    // the pad's falloff well outside radius + 14 (Ridge Run: 58 m out), and
    // a rider who crashed there was left short of the line on a flat.
    let radius = a.radius + 14;
    for (const piste of PISTE_CATALOG) {
      if (piste.to !== anchorId) continue;
      const profile = terrain.pisteProfiles.find((p) => p.id === piste.id);
      const end = profile?.samples[profile.samples.length - 1];
      if (end) radius = Math.max(radius, Math.hypot(end.x - a.x, end.z - a.z) + 6);
    }
    regions.push({
      id,
      kind: 'run-finish',
      position: { x: a.x, y: terrain.anchorY[anchorId], z: a.z },
      radius,
    });
  }

  const finishesFor: Record<string, string[]> = {
    'summit-line': [PINEPEAK_IDS.finishVillage],
    'pine-traverse': [PINEPEAK_IDS.finishPineBase, PINEPEAK_IDS.finishVillage],
    'ridge-run': [PINEPEAK_IDS.finishRidgeBase, PINEPEAK_IDS.finishVillage],
    'lake-route': [PINEPEAK_IDS.finishVillage],
    'village-descent': [PINEPEAK_IDS.finishVillage],
  };

  // --- pistes + start gates ---
  for (const piste of PISTE_CATALOG) {
    const profile = profiles.get(piste.id)!;
    // Start gate ~70 m in (clear of plazas/boarding pads that share the top).
    const gate = sampleAt(profile, piste.from === 'summit' ? 60 : 75);
    const startId = piste.startRegionId;
    regions.push({
      id: startId,
      kind: 'run-start',
      position: { x: gate.x, y: gate.y, z: gate.z },
      radius: profile.halfWidth + 6,
      finishRegionIds: finishesFor[piste.id]!,
    });
    // "Back to the start": just uphill of the gate, so the run still opens
    // by crossing it (a retry never starts the timer from a standstill).
    const retryAt = sampleAt(profile, Math.max(4, gate.s - (profile.halfWidth + 6) - 8));
    spawnPoints.push({
      id: piste.retrySpawnId,
      position: { x: retryAt.x, y: heightAt(retryAt.x, retryAt.z) + 1.2, z: retryAt.z },
      yawDeg: yawToward(retryAt, gate),
    });
    const centerline: Vec3[] = [];
    for (let i = 0; i < profile.samples.length; i += 3) {
      const p = profile.samples[i]!;
      centerline.push({ x: p.x, y: heightAt(p.x, p.z), z: p.z });
    }
    const last = profile.samples[profile.samples.length - 1]!;
    centerline.push({ x: last.x, y: heightAt(last.x, last.z), z: last.z });
    pistes.push({
      id: piste.id,
      name: piste.name,
      difficulty: piste.difficulty,
      centerline,
      width: piste.width,
      startRegionId: startId,
    });
    // Trail sign beside the top of each piste.
    const first = profile.samples[Math.min(profile.samples.length - 1, 6)]!;
    const next = profile.samples[Math.min(profile.samples.length - 1, 10)]!;
    const dx = next.x - first.x;
    const dz = next.z - first.z;
    const len = Math.hypot(dx, dz) || 1;
    const sx = first.x + (-dz / len) * (profile.halfWidth + 3);
    const sz = first.z + (dx / len) * (profile.halfWidth + 3);
    signs.push({
      position: { x: sx, y: heightAt(sx, sz), z: sz },
      yawDeg: yawToward(first, next) + 180,
      label: piste.name,
      difficulty: piste.difficulty,
    });
  }

  // --- spawns ---
  // Spawn on the higher launch shoulder, clear of the lift unloading pad.
  const spawnAt = SUMMIT_LAUNCH_POINTS[0]!;
  const spawnLook = SUMMIT_LAUNCH_POINTS[1]!;
  spawnPoints.push({
    id: PINEPEAK_IDS.spawnSummit,
    position: { x: spawnAt.x, y: heightAt(spawnAt.x, spawnAt.z) + 1.2, z: spawnAt.z },
    yawDeg: yawToward(spawnAt, spawnLook),
  });

  // --- lifts ---
  const lifts: LiftDefinition[] = [];
  for (const layout of LIFTS) {
    const path = computeLiftPath(layout, heightAt);
    const exitId = `exit-${layout.id}`;
    // One entry, one exit — both derived from the station placement: riders
    // board in a small gate on the up lane just before the bottom loading
    // point, and are released at the top unloading point, a little way down
    // the unload ramp (see liftLoadingPlan / liftUnloadPlan).
    const unload = liftUnloadPlan(layout);
    spawnPoints.push({
      id: exitId,
      position: {
        x: unload.exit.x,
        y: heightAt(unload.exit.x, unload.exit.z) + 1.1,
        z: unload.exit.z,
      },
      yawDeg: yawToward(unload.exit, {
        x: unload.exit.x + unload.heading.x,
        z: unload.exit.z + unload.heading.z,
      }),
    });
    const boardingId = `board-${layout.id}`;
    const bottom = path[0]!;
    // The rider boards from the side gate's zone, beside the queue maze —
    // never from inside the lane, which meant riding through the queue.
    const lane = liftPriorityLane(layout);
    regions.push({
      id: boardingId,
      kind: 'lift-boarding',
      position: { x: lane.zone.x, y: heightAt(lane.zone.x, lane.zone.z), z: lane.zone.z },
      radius: lane.radius,
    });
    const top = path[path.length - 1]!;
    lifts.push({
      id: layout.id,
      name: layout.name,
      type: 'chairlift',
      path,
      bottomStation: { x: bottom.x, y: heightAt(bottom.x, bottom.z), z: bottom.z },
      topStation: { x: top.x, y: heightAt(top.x, top.z), z: top.z },
      speedMetersPerSecond: layout.speedMs,
      boardingRegionId: boardingId,
      exitSpawnId: exitId,
      seatDropM: SEAT_DROP_M,
      returnSide: layout.returnSide,
      exitChoices: exitChoices(layout, heightAt),
      // A top with side exits is a plaza the rider has to cross whichever way
      // they go: the dismount push is authored from that, never inferred at
      // runtime from the (HUD/facing) exitChoices data.
      plazaTop: layout.exit.choices !== undefined,
      boardingVia: lane.via,
      unloadVia: liftUnloadVia(layout),
    });
  }

  const kickers = placeKickers(terrain);
  const jibs = placeJibs(terrain);
  return {
    terrain,
    kickers,
    jibs,
    tokens: placeTokens(terrain, kickers),
    instructors: placeInstructors(terrain),
    lodgeDoor: placeLodgeDoor(terrain),
    guide: placeGuide(terrain),
    helipad: placeHelipad(terrain),
    nets: placeSafetyNets(terrain),
    definition: {
      id: 'pinepeak',
      name: 'PinePeak Mountain Resort',
      spawnPoints,
      pistes,
      catTracks: CONNECTORS.map((track) => ({
        centerline: sampleCurve(track.points, 12),
        width: track.width,
      })),
      lifts,
      regions,
      signs,
      jibs,
      kickers,
    },
  };
}

import { describe, expect, it } from 'vitest';
import {
  bakePinePeakTerrain,
  type PinePeakTerrain,
} from '../src/simulation/mountain/pinepeak/pinepeakTerrain';
import { buildPinePeakMountain } from '../src/simulation/mountain/pinepeak/pinepeakMountain';
import {
  LIFTS,
  PRIORITY_LANE,
  STATION_QUEUE_FENCES,
  stationToWorld,
  liftStationFrame,
  liftUnloadPlan,
  UNLOAD_MIN_OUTWARD,
  worldToStation,
} from '../src/simulation/mountain/pinepeak/pinepeakLayout';
import { LiftLoop, LIFT_CABLE_GAP_M, type LoopSample } from '../src/simulation/mountain/LiftLoop';
import { LiftSystem, type LiftInput } from '../src/simulation/mountain/LiftSystem';
import { regionById, spawnById } from '../src/simulation/mountain/MountainDefinition';
import { stationSolidBoxes } from '../src/render/mountain/pinepeak/pinepeakStations';
import { StubPhysicsWorld } from './helpers/StubPhysicsWorld';
import { testPlayerState } from './helpers/testPlayerState';
import { FIXED_DT } from '../src/simulation/config';

/**
 * The chairlift rope as one loop, on the real PinePeak lifts: chairs never
 * touch a station solid, boarding happens only in the gate at the bottom
 * loading point, and the exit lies on the unload side of the top station.
 */

let terrain: PinePeakTerrain | null = null;
const baked = (): PinePeakTerrain => (terrain ??= bakePinePeakTerrain());
const mountain = () => buildPinePeakMountain(baked());

/** Chair footprint (m): 2.3 across the heading, 0.8 along it. */
const CHAIR_HALF_ACROSS = 1.15;
const CHAIR_HALF_ALONG = 0.4;

describe('PinePeak lift loop', () => {
  it('chairs never enter a station solid, on any lift, all the way round', () => {
    const def = mountain().definition;
    for (const lift of def.lifts) {
      const layout = LIFTS.find((l) => l.id === lift.id)!;
      const loop = new LiftLoop(lift.path, lift.returnSide ?? 1);
      const s: LoopSample = { x: 0, y: 0, z: 0, yaw: 0 };
      for (const isTop of [false, true]) {
        const frame = liftStationFrame(layout, isTop);
        // Solids in the template frame; the roof (last box) is above the chairs.
        const boxes = stationSolidBoxes(isTop).slice(0, -1);
        for (let a = 0; a <= loop.totalLength; a += 0.1) {
          loop.poseAt(a, s);
          // Only near this station.
          const local0 = worldToStation(frame, s.x, s.z);
          if (Math.hypot(local0.x, local0.y + 4.3) > 16) continue;
          const hx = Math.sin(s.yaw);
          const hz = -Math.cos(s.yaw);
          for (const [ca, cb] of [
            [-1, -1],
            [-1, 1],
            [1, -1],
            [1, 1],
            [0, 0],
          ] as const) {
            const wx = s.x + hx * ca * CHAIR_HALF_ALONG + hz * -cb * CHAIR_HALF_ACROSS;
            const wz = s.z + hz * ca * CHAIR_HALF_ALONG + hx * cb * CHAIR_HALF_ACROSS;
            const p = worldToStation(frame, wx, wz);
            for (const [bx, by, w, l] of boxes) {
              const inside = Math.abs(p.x - bx) < w / 2 && Math.abs(p.y - by) < l / 2;
              expect(
                inside,
                `${lift.id} ${isTop ? 'top' : 'bottom'} arc ${a.toFixed(1)} vs solid ${bx},${by}`,
              ).toBe(false);
            }
          }
        }
      }
    }
  });

  it('every lift loads on its up lane and unloads on the same lane at the top', () => {
    const def = mountain().definition;
    for (const lift of def.lifts) {
      const layout = LIFTS.find((l) => l.id === lift.id)!;
      const bottom = liftStationFrame(layout, false);
      const top = liftStationFrame(layout, true);
      const load = worldToStation(bottom, lift.path[0]!.x, lift.path[0]!.z);
      const unload = worldToStation(
        top,
        lift.path[lift.path.length - 1]!.x,
        lift.path[lift.path.length - 1]!.z,
      );
      // Template frame (before any mirroring the frame already includes):
      // bottom loads at (−2.6, 7.7), top unloads at (+2.6, 7.7).
      expect(load.x, lift.id).toBeCloseTo(-LIFT_CABLE_GAP_M / 2, 6);
      expect(load.y, lift.id).toBeCloseTo(7.7, 6);
      expect(unload.x, lift.id).toBeCloseTo(LIFT_CABLE_GAP_M / 2, 6);
      expect(unload.y, lift.id).toBeCloseTo(7.7, 6);
    }
  });
});

function makeSystem(def = mountain().definition, at = { x: 0, y: 0, z: 0 }) {
  const physics = new StubPhysicsWorld();
  const handle = physics.createBody({
    bodyType: 'dynamic',
    shape: { kind: 'capsule', halfHeight: 0.5, radius: 0.3 },
    position: at,
    lockRotations: true,
  });
  return { system: new LiftSystem(def, physics, handle), def };
}

const PRESS: LiftInput = { interactPressed: true, liftSpeedToggle: false, liftSkipToTop: false };

/** Stops in the lift's boarding zone and rides the hold out to the chair,
 *  returning every position on the way (station template frame). */
function boardFromZone(def: ReturnType<typeof mountain>['definition'], liftIndex: number) {
  const lift = def.lifts[liftIndex]!;
  const layout = LIFTS.find((l) => l.id === lift.id)!;
  const zone = regionById(def, lift.boardingRegionId)!;
  const frame = liftStationFrame(layout, false);
  const { system } = makeSystem(def);
  const player = testPlayerState({
    position: { x: zone.position.x, y: lift.path[0]!.y - 1.8, z: zone.position.z },
    velocity: { x: 0, y: 0, z: 0 },
    grounded: true,
  });
  system.update(0, FIXED_DT, player, PRESS);
  const trail = [worldToStation(frame, player.position.x, player.position.z)];
  let tick = 1;
  while (system.transport.status === 'LIFT_BOARDING' && tick < 600) {
    system.update(tick++, FIXED_DT, player, { ...PRESS, interactPressed: false });
    trail.push(worldToStation(frame, player.position.x, player.position.z));
  }
  return { system, player, lift, layout, trail, ticks: tick };
}

describe('PinePeak boarding', () => {
  it('the boarding zone is a small disc beside the queue maze, outside its fence', () => {
    const def = mountain().definition;
    for (const lift of def.lifts) {
      const layout = LIFTS.find((l) => l.id === lift.id)!;
      const region = regionById(def, lift.boardingRegionId)!;
      expect(region.box, lift.id).toBeUndefined();
      expect(region.radius).toBe(PRIORITY_LANE.radiusM);
      const local = worldToStation(
        liftStationFrame(layout, false),
        region.position.x,
        region.position.z,
      );
      expect(local.x).toBeCloseTo(PRIORITY_LANE.zone[0], 6);
      expect(local.y).toBeCloseTo(PRIORITY_LANE.zone[1], 6);
      // Wholly outside the maze's outer wall, on the queue side.
      expect(local.x + region.radius).toBeLessThan(STATION_QUEUE_FENCES.maze.x0);
    }
  });

  it('boards only from the zone — not in the lane, the maze, a few metres off or at the top', () => {
    const def = mountain().definition;
    for (const lift of def.lifts) {
      const layout = LIFTS.find((l) => l.id === lift.id)!;
      const frame = liftStationFrame(layout, false);
      const tryBoard = (p: { x: number; z: number }): boolean => {
        const { system } = makeSystem(def);
        const player = testPlayerState({
          position: { x: p.x, y: 0, z: p.z },
          velocity: { x: 0, y: 0, z: 0 },
          grounded: true,
        });
        system.update(0, FIXED_DT, player, PRESS);
        return system.transport.status === 'LIFT_BOARDING';
      };
      const at = (bx: number, by: number) => stationToWorld(frame, bx, by);
      const [zx, zy] = PRIORITY_LANE.zone;
      expect(tryBoard(at(zx, zy)), `${lift.id} zone centre`).toBe(true);
      expect(tryBoard(at(zx - 1.5, zy + 1)), `${lift.id} in the zone`).toBe(true);
      expect(tryBoard(at(zx - 4, zy)), `${lift.id} a few metres off`).toBe(false);
      expect(tryBoard(at(-7.5, -3)), `${lift.id} inside the maze`).toBe(false);
      expect(tryBoard(at(-2.6, 6)), `${lift.id} in the loading lane`).toBe(false);
      expect(tryBoard(at(2.6, 6)), `${lift.id} return lane`).toBe(false);
      const top = lift.path[lift.path.length - 1]!;
      expect(tryBoard(top), `${lift.id} top station`).toBe(false);
    }
  });

  it('is carried round the maze, through the side gate and the pen, onto the chair', () => {
    const def = mountain().definition;
    for (let index = 0; index < def.lifts.length; index++) {
      const { system, player, lift, trail, ticks } = boardFromZone(def, index);
      expect(system.transport.status, lift.id).toBe('ON_LIFT');
      // A skating pace, not a dash and not a wait: a few seconds.
      expect(ticks * FIXED_DT).toBeGreaterThan(3);
      expect(ticks * FIXED_DT).toBeLessThan(8);
      const gate = PRIORITY_LANE.gate;
      const maze = STATION_QUEUE_FENCES.maze;
      for (let i = 1; i < trail.length; i++) {
        const a = trail[i - 1]!;
        const b = trail[i]!;
        // Never a jump.
        expect(Math.hypot(b.x - a.x, b.y - a.y)).toBeLessThan(0.15);
        // Never inside the maze (STATION_QUEUE_FENCES.maze).
        expect(
          b.x > maze.x0 && b.x < maze.x1 && b.y < maze.y1,
          `${lift.id} in the maze at ${i}`,
        ).toBe(false);
        // Through the pen's outer fence only at the gate…
        if (a.x < gate.x !== b.x < gate.x) {
          expect(b.y).toBeGreaterThan(gate.y0);
          expect(b.y).toBeLessThan(gate.y1);
        }
        // …and into the lane only past the end of the lane-side fence.
        if (a.x < maze.x1 !== b.x < maze.x1)
          expect(b.y).toBeGreaterThan(STATION_QUEUE_FENCES.laneFenceTopY);
      }
      // On the seat at the loading point.
      expect(
        Math.hypot(player.position.x - lift.path[0]!.x, player.position.z - lift.path[0]!.z),
      ).toBeLessThan(0.5);
    }
  });
});

describe('PinePeak unload exit', () => {
  it('lies just out of the chute, on the unload side, clear of solids and the return lane', () => {
    const def = mountain().definition;
    for (const lift of def.lifts) {
      const layout = LIFTS.find((l) => l.id === lift.id)!;
      const exit = spawnById(def, lift.exitSpawnId)!;
      const plan = liftUnloadPlan(layout);
      const top = liftStationFrame(layout, true);
      const local = worldToStation(top, exit.position.x, exit.position.z);
      // Chute mouth of the TOP template: x ≈ 11.5, level with its middle.
      expect(local.x, lift.id).toBeGreaterThan(9.5);
      expect(local.x, lift.id).toBeLessThan(14);
      expect(local.y, lift.id).toBeGreaterThan(2);
      expect(local.y, lift.id).toBeLessThan(4);
      // Never inside a solid (columns, walls, drive house, cabin), with margin.
      for (const [bx, by, w, l] of stationSolidBoxes(true)) {
        const inside = Math.abs(local.x - bx) < w / 2 + 0.6 && Math.abs(local.y - by) < l / 2 + 0.6;
        expect(inside, `${lift.id} exit vs solid ${bx},${by}`).toBe(false);
      }
      // Heading: away from the return rope, at least UNLOAD_MIN_OUTWARD.
      const yaw = (exit.yawDeg * Math.PI) / 180;
      const hx = Math.sin(yaw);
      const hz = -Math.cos(yaw);
      expect(hx * plan.outward.x + hz * plan.outward.z, lift.id).toBeGreaterThanOrEqual(
        UNLOAD_MIN_OUTWARD - 1e-6,
      );
      // 40 m along the heading: never back in the station's footprint, never
      // across the up line to the return side (lateral toward the return rope).
      const path = def.lifts.find((l) => l.id === lift.id)!.path;
      const a = path[0]!;
      const b = path[path.length - 1]!;
      const len = Math.hypot(b.x - a.x, b.z - a.z);
      const ux = (b.x - a.x) / len;
      const uz = (b.z - a.z) / len;
      const side = lift.returnSide ?? 1;
      const lx = -uz * side;
      const lz = ux * side;
      for (let d = 0; d <= 40; d += 1) {
        const x = exit.position.x + hx * d;
        const z = exit.position.z + hz * d;
        const lateral = (x - b.x) * lx + (z - b.z) * lz; // + = toward the return rope
        expect(lateral, `${lift.id} ${d} m along the exit heading`).toBeLessThan(-4);
        const p = worldToStation(top, x, z);
        for (const [bx, by, w, l] of stationSolidBoxes(true)) {
          expect(
            Math.abs(p.x - bx) < w / 2 && Math.abs(p.y - by) < l / 2,
            `${lift.id} heading crosses solid ${bx},${by}`,
          ).toBe(false);
        }
      }
    }
  });

  it('is released at the exit spawn after the chair reaches the unloading point', () => {
    const def = mountain().definition;
    const lift = def.lifts[1]!;
    const exit = spawnById(def, lift.exitSpawnId)!;
    const { system, player, layout } = boardFromZone(def, 1);
    expect(system.transport.status).toBe('ON_LIFT');
    system.update(800, FIXED_DT, player, { ...PRESS, interactPressed: false, liftSkipToTop: true });
    expect(system.transport.status).toBe('DISEMBARKING');
    // Slides from the seat out through the chute rather than appearing at
    // the exit: between the rails (y 0.9…5.6) all the way along them.
    const top = liftStationFrame(layout, true);
    let tick = 801;
    while (system.transport.status === 'DISEMBARKING' && tick < 1300) {
      system.update(tick++, FIXED_DT, player, { ...PRESS, interactPressed: false });
      const p = worldToStation(top, player.position.x, player.position.z);
      if (p.x > 6.6 && p.x < 10) {
        const upper = 5.6 - ((p.x - 6.6) / 3.4) * 0.6;
        const lower = 2.0 - ((p.x - 6.6) / 3.4) * 1.1;
        expect(p.y).toBeLessThan(upper - 0.3);
        expect(p.y).toBeGreaterThan(lower + 0.3);
      }
    }
    expect(system.transport.status).toBe('RIDING');
    expect(player.position.x).toBeCloseTo(exit.position.x, 3);
    expect(player.position.z).toBeCloseTo(exit.position.z, 3);
  });
});

describe('PinePeak lift system loop', () => {
  it('every chair keeps moving continuously round the whole loop, deterministically', () => {
    const def = mountain().definition;
    const lift = def.lifts[1]!;
    const a = makeSystem(def).system;
    const b = makeSystem(def).system;
    const far = testPlayerState({ position: { x: 5000, y: 0, z: 5000 }, grounded: true });
    const idle: LiftInput = {
      interactPressed: false,
      liftSpeedToggle: false,
      liftSkipToTop: false,
    };
    const first = a.chairPoses(lift.id)[0]!;
    let prev = { ...first.position, yaw: first.yaw };
    let maxStep = 0;
    let turned = 0;
    // Two full trips round the loop (5 m/s; phase length ≈ loop + slow zones).
    for (let i = 0; i < 60 * 900; i++) {
      a.update(i, FIXED_DT, far, idle);
      b.update(i, FIXED_DT, far, idle);
      if (i % 30 !== 0) continue;
      const pa = a.chairPoses(lift.id);
      const pb = b.chairPoses(lift.id);
      for (let k = 0; k < pa.length; k++) {
        expect(pa[k]!.arc).toBe(pb[k]!.arc);
        expect(pa[k]!.yaw).toBe(pb[k]!.yaw);
      }
      const p0 = pa[0]!;
      maxStep = Math.max(
        maxStep,
        Math.hypot(p0.position.x - prev.x, p0.position.y - prev.y, p0.position.z - prev.z),
      );
      let dyaw = p0.yaw - prev.yaw;
      dyaw -= Math.round(dyaw / (2 * Math.PI)) * 2 * Math.PI;
      turned += dyaw;
      prev = { ...p0.position, yaw: p0.yaw };
    }
    // Half a second at 5 m/s is 2.5 m: no teleport anywhere on the loop.
    expect(maxStep).toBeLessThan(2.6);
    // Two turnarounds per lap, all in the same sense: ≥ one full lap of heading.
    expect(Math.abs(turned)).toBeGreaterThan(2 * Math.PI);
  });
});

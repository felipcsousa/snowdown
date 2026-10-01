import { describe, expect, it } from 'vitest';
import {
  bakePinePeakTerrain,
  type PinePeakTerrain,
} from '../src/simulation/mountain/pinepeak/pinepeakTerrain';
import { buildPinePeakMountain } from '../src/simulation/mountain/pinepeak/pinepeakMountain';
import {
  LIFTS,
  LOADING_GATE,
  liftLoadingPlan,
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

describe('PinePeak boarding gate', () => {
  it('the gate is a ~3 × 4 m box on the up lane just before the loading point', () => {
    const def = mountain().definition;
    for (const lift of def.lifts) {
      const layout = LIFTS.find((l) => l.id === lift.id)!;
      const region = regionById(def, lift.boardingRegionId)!;
      expect(region.box, lift.id).toBeDefined();
      expect(region.box!.halfLength * 2).toBeCloseTo(LOADING_GATE.length, 9);
      expect(region.box!.halfWidth * 2).toBeCloseTo(LOADING_GATE.width, 9);
      // Ends exactly at the loading point, on the lane.
      const load = liftLoadingPlan(layout);
      const back = {
        x: region.position.x + region.box!.dirX * region.box!.halfLength,
        z: region.position.z + region.box!.dirZ * region.box!.halfLength,
      };
      expect(back.x).toBeCloseTo(load.load.x, 6);
      expect(back.z).toBeCloseTo(load.load.z, 6);
    }
  });

  it('boards only inside the gate — not at the top, the return lane or a few metres off', () => {
    const def = mountain().definition;
    for (const lift of def.lifts) {
      const layout = LIFTS.find((l) => l.id === lift.id)!;
      const load = liftLoadingPlan(layout);
      const at = (along: number, out: number) => ({
        x: load.load.x + load.along.x * along + load.out.x * out,
        z: load.load.z + load.along.z * along + load.out.z * out,
      });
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
      // Inside: the middle and the corners of the gate.
      expect(tryBoard(at(-2, 0)), `${lift.id} gate centre`).toBe(true);
      expect(tryBoard(at(-0.2, 1.3)), `${lift.id} corner`).toBe(true);
      expect(tryBoard(at(-3.8, -1.3)), `${lift.id} far corner`).toBe(true);
      // Outside: past the loading point, before the gate, off to a side,
      // in the return lane, and at the top station.
      expect(tryBoard(at(1.5, 0)), `${lift.id} past the loading point`).toBe(false);
      expect(tryBoard(at(-6, 0)), `${lift.id} short of the gate`).toBe(false);
      expect(tryBoard(at(-2, 2.5)), `${lift.id} beside the gate`).toBe(false);
      expect(tryBoard(at(-2, -LIFT_CABLE_GAP_M)), `${lift.id} return lane`).toBe(false);
      const top = lift.path[lift.path.length - 1]!;
      expect(tryBoard(top), `${lift.id} top station`).toBe(false);
      // The old 16 m disc around the loading point is gone.
      expect(tryBoard(at(-8, 0)), `${lift.id} old disc`).toBe(false);
    }
  });

  it('walks the rider in to the loading point during the hold', () => {
    const def = mountain().definition;
    const lift = def.lifts[1]!;
    const layout = LIFTS.find((l) => l.id === lift.id)!;
    const load = liftLoadingPlan(layout);
    const { system } = makeSystem(def);
    const start = { x: load.gate.x, z: load.gate.z };
    const player = testPlayerState({
      position: { x: start.x, y: lift.path[0]!.y - 1.8, z: start.z },
      velocity: { x: 0, y: 0, z: 0 },
      grounded: true,
    });
    system.update(0, FIXED_DT, player, PRESS);
    let last = Math.hypot(player.position.x - lift.path[0]!.x, player.position.z - lift.path[0]!.z);
    for (let i = 1; i <= 72; i++) {
      system.update(i, FIXED_DT, player, { ...PRESS, interactPressed: false });
      const d = Math.hypot(
        player.position.x - lift.path[0]!.x,
        player.position.z - lift.path[0]!.z,
      );
      expect(d).toBeLessThanOrEqual(last + 1e-9); // only ever closer
      last = d;
    }
    expect(system.transport.status).toBe('ON_LIFT');
    expect(last).toBeLessThan(0.5);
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
    const layout = LIFTS.find((l) => l.id === lift.id)!;
    const load = liftLoadingPlan(layout);
    const { system } = makeSystem(def);
    const player = testPlayerState({
      position: { x: load.gate.x, y: lift.path[0]!.y - 1.8, z: load.gate.z },
      velocity: { x: 0, y: 0, z: 0 },
      grounded: true,
    });
    system.update(0, FIXED_DT, player, PRESS);
    for (let i = 1; i <= 72; i++) {
      system.update(i, FIXED_DT, player, { ...PRESS, interactPressed: false });
    }
    expect(system.transport.status).toBe('ON_LIFT');
    system.update(80, FIXED_DT, player, { ...PRESS, interactPressed: false, liftSkipToTop: true });
    expect(system.transport.status).toBe('DISEMBARKING');
    // Slides from the seat to the exit rather than appearing there.
    let tick = 81;
    while (system.transport.status === 'DISEMBARKING' && tick < 400) {
      system.update(tick++, FIXED_DT, player, { ...PRESS, interactPressed: false });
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

import { describe, expect, it } from 'vitest';
import { testPlayerState } from '../../../tests/helpers/testPlayerState';
import type { BodyHandle, PhysicsWorld } from '../../physics/PhysicsWorld';
import { ControlIntentResolver } from '../controls/ControlIntentResolver';
import { ASSIST_BY_MODE, type ControlMode } from '../controls/ControlTypes';
import { SnowboardPhysicsSystem } from './SnowboardPhysicsSystem';

/**
 * How much a held input actually turns the rider: flat snow, speed held
 * constant (turning isolated from slowing down), 1.5 s of the same input.
 * `travel` is the direction of motion, `board` where the board points.
 */
interface Turn {
  boardDeg: number;
  travelDeg: number;
  maxSlipDeg: number;
}

function turn(
  mode: ControlMode,
  speedMs: number,
  input: { steer?: number; edge?: number; brake?: number },
  sec = 1.5,
): Turn {
  let vel = { x: 0, y: 0, z: -speedMs };
  const physics = {
    getLinvel: () => vel,
    setLinvel: (_handle: BodyHandle, v: typeof vel) => {
      vel = { ...v };
    },
  } as unknown as PhysicsWorld;
  const system = new SnowboardPhysicsSystem(physics, 0 as BodyHandle);
  const resolver = new ControlIntentResolver();
  const player = testPlayerState();
  player.grounded = true;
  const edge = input.edge ?? 0;
  const dt = 1 / 60;
  let maxSlipDeg = 0;
  for (let t = 0; t < sec; t += dt) {
    const controls = resolver.resolve(
      {
        steering: input.steer ?? 0,
        heelEdge: mode === 'pro' && edge < 0 ? -edge : 0,
        toeEdge: mode === 'pro' && edge > 0 ? edge : 0,
        frontBackWeight: 0,
        pressure: 0,
        tuck: 0,
        brake: input.brake ?? 0,
        pop: false,
        popScale: 1,
        skate: false,
      },
      mode,
      ASSIST_BY_MODE[mode],
      dt,
    );
    system.update(controls, dt, player);
    const s = Math.hypot(vel.x, vel.z);
    vel = { x: (vel.x / s) * speedMs, y: 0, z: (vel.z / s) * speedMs };
    maxSlipDeg = Math.max(maxSlipDeg, Math.abs(player.board.slipAngleDeg));
  }
  return {
    boardDeg: (player.yaw * 180) / Math.PI,
    travelDeg: (Math.atan2(vel.x, -vel.z) * 180) / Math.PI,
    maxSlipDeg,
  };
}

/** 29, 54 and 90 km/h. */
const SPEEDS = [8, 15, 25];

describe('Simple: more stick is more turn, at any speed', () => {
  it('the travel turns at least as much with every step of the stick', () => {
    for (const speed of SPEEDS) {
      let previous = 0;
      for (const steer of [0.15, 0.3, 0.45, 0.6, 0.8, 1]) {
        const { travelDeg } = turn('simple', speed, { steer });
        expect(travelDeg, `${speed} m/s, stick ${steer}`).toBeGreaterThanOrEqual(previous - 0.5);
        previous = travelDeg;
      }
    }
  });

  it('the board never runs away from the travel: full stick stays a carve', () => {
    for (const speed of SPEEDS) {
      const full = turn('simple', speed, { steer: 1 });
      expect(full.maxSlipDeg, `${speed} m/s`).toBeLessThan(8);
      expect(full.boardDeg - full.travelDeg, `${speed} m/s`).toBeLessThan(8);
    }
    // 90 km/h, full stick: it used to turn the travel 10° with the board at
    // 143°. The grip pays for about 40° — and that is what the rider gets.
    expect(turn('simple', 25, { steer: 1 }).travelDeg).toBeGreaterThan(35);
  });

  it('left and right are mirror images', () => {
    for (const speed of SPEEDS) {
      const left = turn('simple', speed, { steer: -1 }, 0.5);
      const right = turn('simple', speed, { steer: 1 }, 0.5);
      expect(left.travelDeg).toBeCloseTo(-right.travelDeg, 6);
      expect(left.boardDeg).toBeCloseTo(-right.boardDeg, 6);
    }
  });

  it('a slow board still pivots freely', () => {
    expect(turn('simple', 4, { steer: 1 }).boardDeg).toBeGreaterThan(100);
  });

  it('the brake gives the skid back: board across, travel straight on', () => {
    for (const speed of SPEEDS) {
      const stop = turn('simple', speed, { steer: 1, brake: 1 });
      expect(stop.maxSlipDeg, `${speed} m/s`).toBeGreaterThan(40);
    }
  });
});

describe('Pro: untouched by the Simple assist', () => {
  it('the lean steers, on either edge: the edge side does not pick the turn', () => {
    for (const speed of [8, 15]) {
      const toe = turn('pro', speed, { steer: 1, edge: 0.75 });
      const heel = turn('pro', speed, { steer: 1, edge: -0.75 });
      expect(toe.travelDeg, `${speed} m/s`).toBeGreaterThan(65);
      expect(toe.maxSlipDeg, `${speed} m/s`).toBeLessThan(5);
      expect(heel.travelDeg).toBeCloseTo(toe.travelDeg, 6);
    }
  });

  it('an edge held without leaning rides straight', () => {
    for (const speed of SPEEDS) {
      for (const edge of [1, -1, 0.4]) {
        const held = turn('pro', speed, { edge });
        expect(held.travelDeg).toBeCloseTo(0, 6);
        expect(held.boardDeg).toBeCloseTo(0, 6);
      }
    }
  });

  it('nothing limits the lean: at 90 km/h a full one breaks the edge loose', () => {
    expect(turn('pro', 25, { steer: 1, edge: 0.75 }).maxSlipDeg).toBeGreaterThan(20);
  });

  it('a flat base does not carve: the lean alone only swings the board', () => {
    const flat = turn('pro', 15, { steer: 1 });
    expect(Math.abs(flat.travelDeg)).toBeLessThan(2);
    expect(flat.boardDeg).toBeGreaterThan(15);
  });
});

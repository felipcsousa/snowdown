import { describe, expect, it } from 'vitest';
import {
  BULLWHEEL_RADIUS_M,
  LIFT_CABLE_GAP_M,
  LIFT_HUB_AHEAD_M,
  LiftLoop,
  bullwheelAngle,
  type LoopSample,
} from './LiftLoop';
import { arcToPhase, phaseToArc, detachSpeedFactor } from './detachProfile';
import type { Vec3 } from '../state/Vec3';

/** A 200 m straight lift climbing 40 m, heading north-east-ish. */
const PATH: Vec3[] = [
  { x: 10, y: 102.8, z: -20 },
  { x: 60, y: 122.8, z: 120 },
  { x: 110, y: 142.8, z: 260 },
];

function sampleAll(loop: LiftLoop, step: number): LoopSample[] {
  const out: LoopSample[] = [];
  for (let a = 0; a <= loop.totalLength + 1e-9; a += step) {
    out.push(loop.poseAt(a, { x: 0, y: 0, z: 0, yaw: 0 }));
  }
  return out;
}

describe('LiftLoop', () => {
  for (const side of [1, -1] as const) {
    describe(`return side ${side}`, () => {
      const loop = new LiftLoop(PATH, side);

      it('is a closed loop: 2 lines + 4 run-outs + 2 half circles', () => {
        const L = loop.lineLength;
        expect(loop.totalLength).toBeCloseTo(
          2 * L + 4 * LIFT_HUB_AHEAD_M + 2 * Math.PI * BULLWHEEL_RADIUS_M,
          6,
        );
        const a = loop.poseAt(0, { x: 0, y: 0, z: 0, yaw: 0 });
        const b = loop.poseAt(loop.totalLength, { x: 0, y: 0, z: 0, yaw: 0 });
        expect(Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z)).toBeLessThan(1e-6);
      });

      it('position is continuous everywhere, yaw only ever changes on the wheels', () => {
        const ds = 0.05;
        const samples = sampleAll(loop, ds);
        for (let i = 1; i < samples.length; i++) {
          const p = samples[i - 1]!;
          const q = samples[i]!;
          // 3D distance can't exceed the arc step (slope makes it equal).
          expect(Math.hypot(q.x - p.x, q.y - p.y, q.z - p.z)).toBeLessThanOrEqual(ds * 1.0001);
        }
      });

      it('the chair turns a full 180° round each wheel, monotonically', () => {
        const [topRun, topArc, topBack, , botRun, botArc, botBack] = loop.breaks as [
          number,
          number,
          number,
          number,
          number,
          number,
          number,
        ];
        expect(topArc - topRun).toBeCloseTo(LIFT_HUB_AHEAD_M, 9);
        const turn = (a0: number, a1: number): number[] => {
          const yaws: number[] = [];
          const s: LoopSample = { x: 0, y: 0, z: 0, yaw: 0 };
          for (let a = a0; a <= a1 + 1e-9; a += (a1 - a0) / 200) yaws.push(loop.poseAt(a, s).yaw);
          // Unwrap.
          const un: number[] = [yaws[0]!];
          for (let i = 1; i < yaws.length; i++) {
            let d = yaws[i]! - yaws[i - 1]!;
            d -= Math.round(d / (2 * Math.PI)) * 2 * Math.PI;
            un.push(un[i - 1]! + d);
          }
          return un;
        };
        for (const [a0, a1] of [
          [topArc, topBack],
          [botArc, botBack],
        ] as const) {
          const un = turn(a0, a1);
          const sign = Math.sign(un[un.length - 1]! - un[0]!);
          expect(Math.abs(un[un.length - 1]! - un[0]!)).toBeCloseTo(Math.PI, 6);
          for (let i = 1; i < un.length; i++) {
            expect((un[i]! - un[i - 1]!) * sign).toBeGreaterThan(0);
          }
        }
        // Both wheels turn the same way; the straight pieces do not turn.
        const top = turn(topArc, topBack);
        const bot = turn(botArc, botBack);
        expect(Math.sign(top[top.length - 1]! - top[0]!)).toBe(
          Math.sign(bot[bot.length - 1]! - bot[0]!),
        );
        const run = turn(topRun, topArc);
        expect(Math.abs(run[run.length - 1]! - run[0]!)).toBeLessThan(1e-9);
        const back = turn(botRun, botArc);
        expect(Math.abs(back[back.length - 1]! - back[0]!)).toBeLessThan(1e-9);
      });

      it('rope at each station: level to the hub, radius 2.6, lines ±2.6 from it', () => {
        const [topRun, topArc, topBack, ret, botRun, botArc, botBack] = loop.breaks as [
          number,
          number,
          number,
          number,
          number,
          number,
          number,
        ];
        const s: LoopSample = { x: 0, y: 0, z: 0, yaw: 0 };
        const top = PATH[PATH.length - 1]!;
        const bottom = PATH[0]!;
        // Level run-outs.
        for (const [a0, a1, y] of [
          [topRun, topBack + LIFT_HUB_AHEAD_M, top.y],
          [botRun, loop.totalLength, bottom.y],
        ] as const) {
          for (let a = a0; a <= a1; a += 0.5) expect(loop.poseAt(a, s).y).toBeCloseTo(y, 9);
        }
        // Constant distance to the hub round each wheel.
        for (const [a0, a1, hub] of [
          [topArc, topBack, loop.hubTop],
          [botArc, botBack, loop.hubBottom],
        ] as const) {
          for (let a = a0; a <= a1; a += 0.25) {
            const p = loop.poseAt(a, s);
            expect(Math.hypot(p.x - hub.x, p.z - hub.z)).toBeCloseTo(BULLWHEEL_RADIUS_M, 6);
          }
        }
        // The hub is 12 m past the end of the up line, half a gap to the return side.
        const f = loop.frame;
        expect((loop.hubTop.x - top.x) * f.ux + (loop.hubTop.z - top.z) * f.uz).toBeCloseTo(12, 9);
        expect((loop.hubTop.x - top.x) * f.lx + (loop.hubTop.z - top.z) * f.lz).toBeCloseTo(
          LIFT_CABLE_GAP_M / 2,
          9,
        );
        expect(
          (loop.hubBottom.x - bottom.x) * f.ux + (loop.hubBottom.z - bottom.z) * f.uz,
        ).toBeCloseTo(-12, 9);
        // Return line sits a full gap toward the return side of the up line.
        const up = loop.poseAt(loop.lineLength / 2, s);
        const upX = up.x;
        const upZ = up.z;
        const down = loop.poseAt(ret + loop.lineLength / 2, s);
        const across = (down.x - upX) * f.lx + (down.z - upZ) * f.lz;
        expect(Math.abs(across - LIFT_CABLE_GAP_M)).toBeLessThan(0.5); // (points differ along the line)
      });

      it('the bullwheel turns with the rope (rim speed = rope speed, right sense)', () => {
        const f = loop.frame;
        const hub = loop.hubTop;
        // Rim point where the up rope meets the wheel: hub − l·r, moving +u.
        const r = BULLWHEEL_RADIUS_M;
        const rim = { x: -f.lx * r, z: -f.lz * r };
        const dphase = 0.01;
        const w = bullwheelAngle(dphase, side) - bullwheelAngle(0, side);
        // three.js rotation.y = θ maps (x, z) → (x cosθ + z sinθ, −x sinθ + z cosθ).
        const moved = {
          x: rim.x * Math.cos(w) + rim.z * Math.sin(w),
          z: -rim.x * Math.sin(w) + rim.z * Math.cos(w),
        };
        const vx = moved.x - rim.x;
        const vz = moved.z - rim.z;
        expect(Math.hypot(vx, vz)).toBeCloseTo(dphase, 4); // angle = arc / radius
        expect(vx * f.ux + vz * f.uz).toBeGreaterThan(0); // toward the wheel's far side
        expect(hub.y).toBeCloseTo(PATH[PATH.length - 1]!.y, 9);
      });

      it('slows through each terminal, including the turnaround', () => {
        const prof = loop.detachProfile();
        const [, topArc, topBack, ret, botRun, botArc, botBack] = loop.breaks as [
          number,
          number,
          number,
          number,
          number,
          number,
          number,
        ];
        for (const a of [
          loop.lineLength - 10,
          topArc + 1,
          (topArc + topBack) / 2,
          topBack + 5,
          botRun + 1,
          (botArc + botBack) / 2,
          botBack + 5,
          5,
        ]) {
          expect(detachSpeedFactor(a, prof), `arc ${a}`).toBeCloseTo(0.3, 9);
        }
        for (const a of [loop.lineLength / 2, ret + loop.lineLength / 2, 100]) {
          expect(detachSpeedFactor(a, prof), `arc ${a}`).toBe(1);
        }
        // phase ↔ arc round trip over the whole loop
        for (let a = 0; a <= loop.totalLength; a += 7) {
          expect(phaseToArc(arcToPhase(a, prof), prof)).toBeCloseTo(a, 6);
        }
        expect(prof.length).toBeCloseTo(loop.totalLength, 9);
      });
    });
  }
});

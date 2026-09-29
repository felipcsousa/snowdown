import { describe, expect, it } from 'vitest';
import { runScenario } from './Scenario';
import { flatGroundScenario } from './definitions';
import { StubPhysicsWorld } from '../helpers/StubPhysicsWorld';
import { createInputSnapshot, type InputSnapshot } from '../../src/simulation/state/InputSnapshot';
import type { SimulationState } from '../../src/simulation/state/SimulationState';
import { STRAP_HOLD_SEC, WALK_SPEED_MS } from '../../src/simulation/systems/OnFootSystem';
import { FIXED_DT } from '../../src/simulation/config';

describe('on foot (hold skate to unstrap, walk, hold again to strap in)', () => {
  it('a hold unstraps, W walks along the facing, a second hold straps back in', () => {
    const hold = Math.ceil(STRAP_HOLD_SEC / FIXED_DT) + 2;
    const log: Array<{ tick: number; onFoot: boolean; x: number; z: number }> = [];
    const input = (tick: number, state: Readonly<SimulationState>): InputSnapshot => {
      const snap = createInputSnapshot(tick);
      const p = state.player;
      log.push({ tick, onFoot: p.onFoot, x: p.position.x, z: p.position.z });
      if (tick >= 30 && tick < 30 + hold) {
        snap.skate = true;
        snap.skatePressed = tick === 30;
      }
      if (tick >= 100 && tick < 160) snap.moveForward = -1; // W
      if (tick >= 200 && tick < 200 + hold) {
        snap.skate = true;
        snap.skatePressed = tick === 200;
      }
      return snap;
    };
    const result = runScenario(
      { ...flatGroundScenario({ ticks: 300 }), input },
      { physics: new StubPhysicsWorld() },
    );
    const at = (t: number) => log.find((e) => e.tick === t)!;
    expect(at(95).onFoot).toBe(true);
    const walked = Math.hypot(at(165).x - at(100).x, at(165).z - at(100).z);
    // ~1 s at walking pace (not a snowboard glide)
    expect(walked).toBeGreaterThan(WALK_SPEED_MS * 0.8);
    expect(walked).toBeLessThan(WALK_SPEED_MS * 1.3);
    // idle on foot: no drift
    expect(Math.hypot(at(195).x - at(170).x, at(195).z - at(170).z)).toBeLessThan(0.05);
    expect(result.finalState.player.onFoot).toBe(false);
  });

  it('WASD is camera-relative: the rider turns to the stick and never walks backwards', () => {
    const hold = Math.ceil(STRAP_HOLD_SEC / FIXED_DT) + 2;
    let view = 0;
    const log: Array<{
      tick: number;
      yaw: number;
      x: number;
      z: number;
      vx: number;
      vz: number;
    }> = [];
    const input = (tick: number, state: Readonly<SimulationState>): InputSnapshot => {
      const snap = createInputSnapshot(tick);
      const p = state.player;
      log.push({
        tick,
        yaw: p.yaw,
        x: p.position.x,
        z: p.position.z,
        vx: p.velocity.x,
        vz: p.velocity.z,
      });
      if (tick === 60) view = p.yaw + Math.PI; // lens in FRONT of the rider
      snap.viewYaw = view;
      if (tick >= 30 && tick < 30 + hold) {
        snap.skate = true;
        snap.skatePressed = tick === 30;
      }
      if (tick >= 100 && tick < 190) snap.moveForward = -1; // W: away from the lens
      if (tick >= 220 && tick < 310) snap.moveRight = 1; // D: lens-right
      return snap;
    };
    runScenario(
      { ...flatGroundScenario({ ticks: 330 }), input },
      { physics: new StubPhysicsWorld() },
    );
    const at = (t: number) => log.find((e) => e.tick === t)!;
    const heading = (a: { x: number; z: number }, b: { x: number; z: number }) =>
      Math.atan2(b.x - a.x, -(b.z - a.z));
    const angle = (a: number, b: number) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));
    const view0 = at(60).yaw + Math.PI;
    // W turned the rider around (about-face) and walked away from the lens
    expect(angle(at(185).yaw, view0)).toBeLessThan(0.05);
    expect(angle(heading(at(150), at(185)), view0)).toBeLessThan(0.1);
    // D: rider faces lens-right and walks that way
    expect(angle(at(305).yaw, view0 + Math.PI / 2)).toBeLessThan(0.05);
    expect(angle(heading(at(270), at(305)), view0 + Math.PI / 2)).toBeLessThan(0.1);
    // never a backwards step: velocity always along the facing
    for (const e of log) {
      if (e.tick < 100 || Math.hypot(e.vx, e.vz) < 0.05) continue;
      expect(e.vx * Math.sin(e.yaw) - e.vz * Math.cos(e.yaw)).toBeGreaterThanOrEqual(-1e-6);
    }
  });

  it('a tap is still a skate push (no unstrap)', () => {
    const input = (tick: number): InputSnapshot => {
      const snap = createInputSnapshot(tick);
      if (tick >= 30 && tick < 34) {
        snap.skate = true;
        snap.skatePressed = tick === 30;
      }
      return snap;
    };
    const result = runScenario(
      { ...flatGroundScenario({ ticks: 120 }), input },
      { physics: new StubPhysicsWorld() },
    );
    expect(result.finalState.player.onFoot).toBe(false);
  });
});

import { describe, expect, it } from 'vitest';
import { RapierPhysicsAdapter } from '../src/physics/RapierPhysicsAdapter';
import { Simulation } from '../src/simulation/Simulation';
import { ASSIST_BY_MODE } from '../src/simulation/controls/ControlTypes';
import { createInputSnapshot } from '../src/simulation/state/InputSnapshot';
import { FIXED_DT, GRAVITY } from '../src/simulation/config';
import {
  buildPinePeakMountain,
  type PinePeakMountain,
} from '../src/simulation/mountain/pinepeak/pinepeakMountain';
import { createPinePeakWorld } from '../src/app/pinepeakBundle';
import { placePinePeakScenery } from '../src/render/mountain/pinepeak/pinepeakWorld';
import { PISTES } from '../src/simulation/mountain/pinepeak/pinepeakLayout';
import type { TrimeshDesc } from '../src/physics/PhysicsWorld';

/**
 * PinePeak rideability: an autopilot that steers along each piste's
 * centerline (Simple mode, brakes above a cruise speed) must complete a
 * TIMED run on every piste — start gate → associated finish — on the real
 * Rapier world with every obstacle collider in place. Also reports the
 * times the medal targets are calibrated against.
 */

let cached: { mountain: PinePeakMountain; obstacles: TrimeshDesc } | null = null;
function world(): { mountain: PinePeakMountain; obstacles: TrimeshDesc } {
  if (!cached) {
    const mountain = buildPinePeakMountain();
    cached = { mountain, obstacles: placePinePeakScenery(mountain).obstacles };
  }
  return cached;
}

const CRUISE_MS: Record<string, number> = {
  green: 13,
  orange: 14,
  blue: 17,
  red: 20,
  black: 21,
};

async function ride(
  pisteId: string,
): Promise<{ timeSec: number; falls: number; finished: boolean }> {
  const { mountain, obstacles } = world();
  const piste = mountain.definition.pistes.find((p) => p.id === pisteId)!;
  const line = piste.centerline;
  const start = line[1]!;
  const physics = new RapierPhysicsAdapter(GRAVITY);
  await physics.init();
  try {
    const setup = createPinePeakWorld(mountain, obstacles);
    const sim = new Simulation({
      physics,
      worldSetup: (p) => {
        const arena = setup(p);
        p.setTranslation(arena.player, { x: start.x, y: start.y + 1.2, z: start.z });
        return { ...arena, spawn: { x: start.x, y: start.y + 1.2, z: start.z } };
      },
      mountain: mountain.definition,
      seed: 7,
      controlMode: 'simple',
      assist: ASSIST_BY_MODE.simple,
    });
    const cruise = CRUISE_MS[piste.difficulty]! * (process.env.RIDE_FAST ? 1.5 : 1);
    // Start facing down the piste (the spawn yaw is the gate heading).
    (sim.state.player as { yaw: number }).yaw = Math.atan2(
      line[3]!.x - start.x,
      -(line[3]!.z - start.z),
    );
    let falls = 0;
    let lastCondition = 'RIDING';
    for (let tick = 0; tick < 200 / FIXED_DT; tick++) {
      const p = sim.state.player;
      let nearest = 0;
      let best = Infinity;
      for (let i = 0; i < line.length; i++) {
        const d = Math.hypot(line[i]!.x - p.position.x, line[i]!.z - p.position.z);
        if (d < best) {
          best = d;
          nearest = i;
        }
      }
      const target = line[Math.min(line.length - 1, nearest + 2)]!;
      const desired = Math.atan2(target.x - p.position.x, -(target.z - p.position.z));
      // Upcoming bend (heading change over the next ~60 m) caps the speed.
      const a0 = line[Math.min(line.length - 1, nearest)]!;
      const a1 = line[Math.min(line.length - 1, nearest + 2)]!;
      const a2 = line[Math.min(line.length - 1, nearest + 5)]!;
      let bend = Math.atan2(a2.x - a1.x, -(a2.z - a1.z)) - Math.atan2(a1.x - a0.x, -(a1.z - a0.z));
      while (bend > Math.PI) bend -= Math.PI * 2;
      while (bend < -Math.PI) bend += Math.PI * 2;
      const speed = Math.hypot(p.velocity.x, p.velocity.z);
      // Steer the board toward the line, damped by the current slip so the
      // board never outruns the line of travel (that's a skid-out).
      const heading = p.yaw;
      let err = desired - heading;
      while (err > Math.PI) err -= Math.PI * 2;
      while (err < -Math.PI) err += Math.PI * 2;
      const input = createInputSnapshot(tick);
      const slipRad = (p.board.slipAngleDeg * Math.PI) / 180;
      input.moveRight = Math.max(-1, Math.min(1, err * 2.0 + slipRad * 0.5));
      const limit = cruise * (1 - Math.min(0.45, Math.abs(bend) * 0.9));
      input.brake = speed > limit ? Math.min(0.6, (speed - limit) / 4) : 0;
      if (Math.abs(p.board.slipAngleDeg) > 25) input.brake = 0;
      input.tuck = speed < cruise * (process.env.RIDE_FAST ? 0.95 : 0.6) ? 1 : 0;
      // Push along on flats (skate) when crawling.
      input.skatePressed = speed < 3 && tick % 40 === 0;
      sim.applyInput(input);
      sim.step();
      if (sim.state.player.condition === 'FALLEN' && lastCondition !== 'FALLEN') {
        falls++;
        if (process.env.RIDE_DEBUG) {
          const q = sim.state.player;
          const prevP = sim.previousState.player;
          console.log(
            'FALL',
            tick,
            q.position.x.toFixed(0),
            q.position.y.toFixed(0),
            q.position.z.toFixed(0),
            'v',
            Math.hypot(prevP.velocity.x, prevP.velocity.z).toFixed(1),
            '->',
            Math.hypot(q.velocity.x, q.velocity.z).toFixed(1),
            'g',
            prevP.grounded,
            q.grounded,
            'slip',
            q.board.slipAngleDeg.toFixed(0),
            'nearest',
            nearest,
          );
        }
      }
      lastCondition = sim.state.player.condition;
      const done = sim.mountainSystems!.runSystem.completed[0];
      if (done) return { timeSec: done.stats.timeSec, falls, finished: true };
    }
    return { timeSec: Infinity, falls, finished: false };
  } finally {
    physics.dispose();
  }
}

describe('PinePeak — every piste is a completable timed run', () => {
  for (const layout of PISTES) {
    it(`${layout.name} (${layout.difficulty})`, { timeout: 180_000 }, async () => {
      const result = await ride(layout.id);
      console.log(
        `[ride] ${layout.id}: ${result.finished ? result.timeSec.toFixed(1) + ' s' : 'DNF'} · falls ${result.falls} · medals ${layout.medals.join('/')}`,
      );
      expect(result.finished).toBe(true);
      expect(result.falls).toBeLessThanOrEqual(2);
      // Bronze is within reach of a careful (braking) rider; gold is not.
      expect(result.timeSec).toBeLessThan(layout.medals[2]);
      expect(result.timeSec).toBeGreaterThan(layout.medals[0]);
    });
  }
});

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
import { regionById, spawnById } from '../src/simulation/mountain/MountainDefinition';
import type { TrimeshDesc } from '../src/physics/PhysicsWorld';
import { detachProfile } from '../src/simulation/mountain/detachProfile';
import { LiftPath } from '../src/simulation/mountain/LiftPath';

/**
 * PinePeak chairlifts end to end on the real Rapier world: stop in the
 * boarding zone, press F, ride the whole cable, get released at the top
 * exit ON the snow and ride away downhill — for every lift.
 */

let cached: { mountain: PinePeakMountain; obstacles: TrimeshDesc; rideable: TrimeshDesc } | null =
  null;
function world(): { mountain: PinePeakMountain; obstacles: TrimeshDesc; rideable: TrimeshDesc } {
  if (!cached) {
    const mountain = buildPinePeakMountain();
    const scenery = placePinePeakScenery(mountain);
    cached = { mountain, obstacles: scenery.obstacles, rideable: scenery.rideable };
  }
  return cached;
}

describe('PinePeak chairlifts', () => {
  for (const liftId of ['summit-express', 'pine-lift', 'ridge-lift']) {
    it(`${liftId}: board → ride → disembark → ride away`, { timeout: 120_000 }, async () => {
      const { mountain, obstacles, rideable } = world();
      const def = mountain.definition;
      const lift = def.lifts.find((l) => l.id === liftId)!;
      const zone = regionById(def, lift.boardingRegionId)!;
      const exit = spawnById(def, lift.exitSpawnId)!;
      const physics = new RapierPhysicsAdapter(GRAVITY);
      await physics.init();
      try {
        const setup = createPinePeakWorld(mountain, obstacles, rideable);
        const start = {
          x: zone.position.x,
          y: mountain.terrain.heightAt(zone.position.x, zone.position.z) + 1,
          z: zone.position.z,
        };
        const sim = new Simulation({
          physics,
          worldSetup: (p) => {
            const arena = setup(p);
            p.setTranslation(arena.player, start);
            return { ...arena, spawn: start };
          },
          mountain: def,
          seed: 3,
          controlMode: 'simple',
          assist: ASSIST_BY_MODE.simple,
        });
        let tick = 0;
        const step = (interact = false): void => {
          const input = createInputSnapshot(tick++);
          input.interactPressed = interact;
          // Hold the brake while waiting so the rider stays in the zone.
          input.brake = sim.state.transport.status === 'RIDING' ? 1 : 0;
          sim.applyInput(input);
          sim.step();
        };
        for (let i = 0; i < 90; i++) step();
        expect(sim.state.player.grounded).toBe(true);
        step(true);
        let rode = false;
        const cable = new LiftPath(lift.path).totalLength;
        // Detachable terminals: both stations are crawled at a fraction of
        // line speed — the ride lasts the profile's phase length.
        const phase = detachProfile(cable).phaseLength;
        const maxTicks = Math.ceil(phase / lift.speedMetersPerSecond / FIXED_DT) + 600;
        for (let i = 0; i < maxTicks; i++) {
          step();
          if (sim.state.transport.status === 'ON_LIFT') rode = true;
          if (rode && sim.state.transport.status === 'RIDING') break;
        }
        expect(rode).toBe(true);
        expect(sim.state.transport.status).toBe('RIDING');
        expect(sim.mountainSystems!.liftSystem.completedRides.map((r) => r.liftId)).toEqual([
          liftId,
        ]);
        const p = sim.state.player.position;
        expect(Math.hypot(p.x - exit.position.x, p.z - exit.position.z)).toBeLessThan(3);

        // Ride away: neutral input for 8 s must leave the station area on
        // the snow, without falling.
        const y0 = p.y;
        const x0 = p.x;
        const z0 = p.z;
        let falls = 0;
        for (let i = 0; i < 8 / FIXED_DT; i++) {
          const input = createInputSnapshot(tick++);
          input.tuck = 1;
          sim.applyInput(input);
          sim.step();
          if (sim.state.player.condition === 'FALLEN') falls++;
          if (process.env.LIFT_DEBUG && i % 30 === 0) {
            const q = sim.state.player;
            console.log(
              liftId,
              i,
              q.position.x.toFixed(1),
              q.position.y.toFixed(1),
              q.position.z.toFixed(1),
              'v',
              Math.hypot(q.velocity.x, q.velocity.z).toFixed(2),
              'g',
              q.grounded,
              'slope',
              q.slopeAngleDeg.toFixed(1),
              'yaw',
              q.yaw.toFixed(2),
              q.condition,
            );
          }
        }
        const q = sim.state.player.position;
        expect(falls).toBe(0);
        expect(Math.hypot(q.x - x0, q.z - z0)).toBeGreaterThan(20);
        expect(q.y).toBeLessThan(y0);
      } finally {
        physics.dispose();
      }
    });
  }
});

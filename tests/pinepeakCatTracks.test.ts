import { describe, expect, it } from 'vitest';
import { createPinePeakWorld } from '../src/app/pinepeakBundle';
import { RapierPhysicsAdapter } from '../src/physics/RapierPhysicsAdapter';
import { Simulation } from '../src/simulation/Simulation';
import { FIXED_DT, GRAVITY } from '../src/simulation/config';
import { ASSIST_BY_MODE } from '../src/simulation/controls/ControlTypes';
import { spawnById } from '../src/simulation/mountain/MountainDefinition';
import { createInputSnapshot } from '../src/simulation/state/InputSnapshot';
import { world } from './helpers/pinepeakAutopilot';

/**
 * The two mid-mountain lifts unload beside their pistes, not on them: a
 * groomed cat-track leads from each top station onto the piste. On the real
 * world (every collider), a rider who gets off and simply follows the track
 * must be carried all the way onto the piste by gravity — no skating, no
 * fall — and is never counted as riding off-piste on the way.
 */
const PUSH_MS = 6;
/** How far ahead on the track the rider aims (m). */
const LOOK_AHEAD_M = 18;

const TRACKS = [
  { liftId: 'pine-lift', pisteId: 'pine-traverse', track: 0 },
  { liftId: 'ridge-lift', pisteId: 'ridge-run', track: 1 },
] as const;

async function rideOff(liftId: string, pisteId: string, trackIndex: number) {
  const { mountain, obstacles, rideable } = world();
  const definition = mountain.definition;
  const lift = definition.lifts.find((l) => l.id === liftId)!;
  const exit = spawnById(definition, lift.exitSpawnId)!;
  const line = definition.catTracks![trackIndex]!.centerline;
  const physics = new RapierPhysicsAdapter(GRAVITY);
  await physics.init();
  try {
    const sim = new Simulation({
      physics,
      worldSetup: createPinePeakWorld(mountain, obstacles, rideable),
      mountain: definition,
      seed: 3,
      controlMode: 'simple',
      assist: ASSIST_BY_MODE.simple,
    });
    expect(sim.warpTo(exit)).toBe(true);
    const yaw = (exit.yawDeg * Math.PI) / 180;
    physics.setLinvel(sim.playerBody, {
      x: Math.sin(yaw) * PUSH_MS,
      y: 0,
      z: -Math.cos(yaw) * PUSH_MS,
    });
    let slowest = Infinity;
    let falls = 0;
    let offPisteTicks = 0;
    for (let tick = 0; tick < 70 / FIXED_DT; tick++) {
      const p = sim.state.player;
      // Aim at the track a little way ahead of the nearest point on it.
      let near = 0;
      let best = Infinity;
      for (let i = 0; i < line.length; i++) {
        const d = Math.hypot(line[i]!.x - p.position.x, line[i]!.z - p.position.z);
        if (d < best) {
          best = d;
          near = i;
        }
      }
      let aim = near;
      while (
        aim < line.length - 1 &&
        Math.hypot(line[aim]!.x - line[near]!.x, line[aim]!.z - line[near]!.z) < LOOK_AHEAD_M
      ) {
        aim++;
      }
      const target = line[aim]!;
      let err = Math.atan2(target.x - p.position.x, -(target.z - p.position.z)) - p.yaw;
      while (err > Math.PI) err -= Math.PI * 2;
      while (err < -Math.PI) err += Math.PI * 2;
      const input = createInputSnapshot(tick);
      input.moveRight = Math.max(-1, Math.min(1, err * 2));
      sim.applyInput(input);
      sim.step();
      if (sim.state.player.condition === 'FALLEN') falls++;
      if (sim.state.piste.offPiste) offPisteTicks++;
      if (tick > 60) slowest = Math.min(slowest, Math.hypot(p.velocity.x, p.velocity.z));
      if (sim.state.piste.currentPisteId === pisteId) {
        return { reached: pisteId, sec: tick * FIXED_DT, slowest, falls, offPisteTicks };
      }
    }
    const end = sim.state.player.position;
    return {
      reached: `stopped at ${end.x.toFixed(0)},${end.z.toFixed(0)}`,
      sec: Infinity,
      slowest,
      falls,
      offPisteTicks,
    };
  } finally {
    physics.dispose();
  }
}

describe('cat-tracks from the mid-mountain lifts', () => {
  it('there is one per lift that does not unload on a piste', () => {
    expect(world().mountain.definition.catTracks).toHaveLength(TRACKS.length);
  });

  for (const { liftId, pisteId, track } of TRACKS) {
    it(`${liftId}: the track carries the rider onto ${pisteId} by gravity alone`, async () => {
      const ride = await rideOff(liftId, pisteId, track);
      expect(ride.reached).toBe(pisteId);
      expect(ride.falls).toBe(0);
      // Never slower than a walk: the rider does not have to skate.
      expect(ride.slowest).toBeGreaterThan(2);
      // Groomed all the way: the track is not off-piste.
      expect(ride.offPisteTicks).toBe(0);
    }, 60000);
  }
});

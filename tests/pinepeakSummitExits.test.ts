import { describe, expect, it } from 'vitest';
import { createPinePeakWorld } from '../src/app/pinepeakBundle';
import { RapierPhysicsAdapter } from '../src/physics/RapierPhysicsAdapter';
import { Simulation } from '../src/simulation/Simulation';
import { FIXED_DT, GRAVITY } from '../src/simulation/config';
import { ASSIST_BY_MODE } from '../src/simulation/controls/ControlTypes';
import { spawnById } from '../src/simulation/mountain/MountainDefinition';
import { createInputSnapshot } from '../src/simulation/state/InputSnapshot';
import type { Vec3 } from '../src/simulation/state/Vec3';
import { world } from './helpers/pinepeakAutopilot';

/**
 * Getting off the Summit Express: straight ahead is the Summit Line, leaning
 * left or right releases the rider toward Pine Traverse or Ridge Run. On the
 * real world (every collider), each exit must simply carry a rider who holds
 * that heading into the chosen piste's start — no skating, no crash.
 */
const PUSH_MS = 6;

async function leave(pose: { position: Vec3; yawDeg: number }, startRegionId: string) {
  const yawDeg = pose.yawDeg;
  const { mountain, obstacles, rideable } = world();
  const definition = mountain.definition;
  const gate = definition.regions.find((r) => r.id === startRegionId)!;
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
    expect(sim.warpTo(pose)).toBe(true);
    const yaw = (yawDeg * Math.PI) / 180;
    physics.setLinvel(sim.playerBody, {
      x: Math.sin(yaw) * PUSH_MS,
      y: 0,
      z: -Math.cos(yaw) * PUSH_MS,
    });
    let slowest = Infinity;
    let falls = 0;
    for (let tick = 0; tick < 16 / FIXED_DT; tick++) {
      const p = sim.state.player;
      // Hold the heading toward the gate, as a rider aiming for it would.
      let err =
        Math.atan2(gate.position.x - p.position.x, -(gate.position.z - p.position.z)) - p.yaw;
      while (err > Math.PI) err -= Math.PI * 2;
      while (err < -Math.PI) err += Math.PI * 2;
      const input = createInputSnapshot(tick);
      input.moveRight = Math.max(-1, Math.min(1, err * 2));
      sim.applyInput(input);
      sim.step();
      if (sim.state.player.condition === 'FALLEN') falls++;
      if (tick > 30) slowest = Math.min(slowest, Math.hypot(p.velocity.x, p.velocity.z));
      if (sim.state.run.status === 'RUNNING') {
        return { reached: sim.state.run.startRegionId, sec: tick * FIXED_DT, slowest, falls };
      }
    }
    const end = sim.state.player.position;
    return {
      reached: `stopped at ${end.x.toFixed(0)},${end.z.toFixed(0)}`,
      sec: Infinity,
      slowest,
      falls,
    };
  } finally {
    physics.dispose();
  }
}

describe('Summit Express exits', () => {
  const lift = world().mountain.definition.lifts.find((l) => l.id === 'summit-express')!;
  const exit = spawnById(world().mountain.definition, lift.exitSpawnId)!;

  it('names a side exit for each of the other two summit pistes', () => {
    expect(lift.exitChoices?.left?.label).toBe('Pine Traverse');
    expect(lift.exitChoices?.right?.label).toBe('Ridge Run');
    // Left of the exit's own heading, and right of it.
    expect(lift.exitChoices!.left!.yawDeg).toBeLessThan(exit.yawDeg - 20);
    expect(lift.exitChoices!.right!.yawDeg).toBeGreaterThan(exit.yawDeg + 20);
  });

  const cases: Array<[string, () => { position: Vec3; yawDeg: number }, string]> = [
    ['straight ahead', () => exit, 'start-summit-line'],
    ['left', () => lift.exitChoices!.left!, 'start-pine-traverse'],
    ['right', () => lift.exitChoices!.right!, 'start-ridge-run'],
  ];
  for (const [name, pose, startRegionId] of cases) {
    it(`${name} coasts into ${startRegionId} without a push or a crash`, async () => {
      const result = await leave(pose(), startRegionId);
      expect(result.reached).toBe(startRegionId);
      expect(result.falls).toBe(0);
      expect(result.sec).toBeLessThan(14);
      // Never down to a crawl: no skating across the plaza.
      expect(result.slowest).toBeGreaterThan(2);
    }, 120_000);
  }
});

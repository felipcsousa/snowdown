import { describe, expect, it } from 'vitest';
import { buildPinePeakMountain } from './pinepeakMountain';
import { jibColliders, jibMesh } from './pinepeakFeatures';
import { RapierPhysicsAdapter } from '../../../physics/RapierPhysicsAdapter';
import { GRAVITY, PLAYER_HALF_EXTENT } from '../../config';
import { Simulation } from '../../Simulation';
import { createBootstrapArena } from '../../systems/WorldSetup';

const mountain = buildPinePeakMountain();
describe('park entry contacts', () => {
  it('box and entry ramp have upward faces and sit flush across the terrain', () => {
    for (const jib of mountain.jibs) {
      const { positions: p, top } = jibMesh(jib, mountain.terrain.heightAt);
      for (let i = 0; i < top.length; i += 3) {
        const a = top[i]! * 3,
          b = top[i + 1]! * 3,
          c = top[i + 2]! * 3;
        const normalY =
          (p[b + 2]! - p[a + 2]!) * (p[c]! - p[a]!) - (p[b]! - p[a]!) * (p[c + 2]! - p[a + 2]!);
        expect(normalY).toBeGreaterThan(0);
      }
      for (const i of [0, 3])
        expect(p[i + 1]).toBeCloseTo(mountain.terrain.heightAt(p[i]!, p[i + 2]!) - 0.02);
    }
  });

  it.each([6, 10, 14])('rides onto every authored box at %s m/s without falling', async (speed) => {
    for (const jib of mountain.jibs) {
      const physics = new RapierPhysicsAdapter(GRAVITY);
      await physics.init();
      try {
        const length = Math.hypot(jib.b.x - jib.a.x, jib.b.z - jib.a.z);
        const ux = (jib.b.x - jib.a.x) / length,
          uz = (jib.b.z - jib.a.z) / length;
        const x = jib.a.x - ux * 5,
          z = jib.a.z - uz * 5;
        const spawn = { x, y: mountain.terrain.heightAt(x, z) + PLAYER_HALF_EXTENT + 0.03, z };
        const simulation = new Simulation({
          physics,
          mountain: mountain.definition,
          worldSetup: (world) => {
            const arena = createBootstrapArena(world, { ground: null, playerSpawn: spawn });
            arena.ground = world.createTerrainCollider(mountain.terrain.grid);
            world.createTrimeshCollider(jibColliders([jib], mountain.terrain.heightAt));
            arena.spawnYaw = Math.atan2(ux, -uz);
            return arena;
          },
        });
        physics.setLinvel(simulation.playerBody, { x: ux * speed, y: 0, z: uz * speed });
        let slid = false;
        let farthest = -5;
        for (let tick = 0; tick < 240; tick++) {
          simulation.step();
          const p = simulation.state.player;
          const along = (p.position.x - jib.a.x) * ux + (p.position.z - jib.a.z) * uz;
          farthest = Math.max(farthest, along);
          slid ||= p.jibSec > 0;
          expect(p.condition, `${jib.id} tick ${tick} at ${along.toFixed(2)}m`).toBe('RIDING');
          if (along > length + 1) break;
        }
        expect(slid, jib.id).toBe(true);
        expect(farthest, jib.id).toBeGreaterThan(length);
      } finally {
        physics.dispose();
      }
    }
  });
});

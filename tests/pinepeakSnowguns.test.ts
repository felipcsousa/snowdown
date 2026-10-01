import { describe, expect, it } from 'vitest';
import { bakePinePeakSync } from '../src/app/pinepeakBake';
import {
  SNOWGUN_KINDS,
  SNOWGUN_BOX,
  addSnowgunColliders,
} from '../src/render/mountain/pinepeak/pinepeakSnowguns';
import { ObstacleColliderBuilder } from '../src/render/mountain/pinepeak/pinepeakColliders';
import { segmentDistance } from '../src/simulation/mountain/PisteTrackingSystem';

describe('snowgun placement', () => {
  const { mountain, scenery } = bakePinePeakSync();
  it('ships all three models on piste shoulders, with clear riding corridors and forests', () => {
    expect(scenery.snowguns.length).toBeGreaterThanOrEqual(10);
    expect(new Set(scenery.snowguns.map((p) => p.kind))).toEqual(new Set(SNOWGUN_KINDS));
    for (const gun of scenery.snowguns) {
      expect(Number.isFinite(gun.baseY)).toBe(true);
      for (const profile of mountain.terrain.pisteProfiles) {
        const distance = Math.min(
          ...profile.samples
            .slice(1)
            .map((p, i) =>
              segmentDistance(gun.x, gun.z, profile.samples[i]!.x, profile.samples[i]!.z, p.x, p.z),
            ),
        );
        expect(distance).toBeGreaterThanOrEqual(profile.halfWidth + 5);
      }
      expect(scenery.trees.core.every((t) => Math.hypot(t.x - gun.x, t.z - gun.z) >= 6)).toBe(true);
      expect(scenery.rocks.every((r) => Math.hypot(r.x - gun.x, r.z - gun.z) >= 6 + r.scale)).toBe(
        true,
      );
    }
  });
  it('bakes obstacles with the same seated height and orientation', async () => {
    const { RapierPhysicsAdapter } = await import('../src/physics/RapierPhysicsAdapter');
    const physics = new RapierPhysicsAdapter({ x: 0, y: 0, z: 0 });
    await physics.init();
    try {
      const builder = new ObstacleColliderBuilder();
      addSnowgunColliders(builder, scenery.snowguns);
      physics.createTrimeshCollider(builder.build());
      physics.step(1 / 60);
      for (const p of scenery.snowguns) {
        const y = p.baseY + SNOWGUN_BOX[p.kind].height * 0.8;
        expect(
          physics.raycast(
            { x: p.x + Math.sin(p.yaw) * 8, y, z: p.z + Math.cos(p.yaw) * 8 },
            { x: -Math.sin(p.yaw), y: 0, z: -Math.cos(p.yaw) },
            16,
          ),
        ).not.toBeNull();
      }
    } finally {
      physics.dispose();
    }
  });
});

import { Box3, Vector3 } from 'three';
import { expect, it } from 'vitest';
import { ObstacleColliderBuilder } from './pinepeakColliders';
import { addLanguageColliders } from './pinepeakLanguageColliders';
import { buildTimingCabins } from './pinepeakCabins';
import type { PropPlacement } from './mountainLanguage';
it('keeps ground-level gate passages open while adding solid uprights and cabins', () => {
  const builder = new ObstacleColliderBuilder();
  addLanguageColliders(builder, [{ kind: 'startGate', x: 10, z: 20, yaw: Math.PI / 2 }], () => 100);
  const { positions } = builder.build();
  const low: number[][] = [];
  for (let i = 0; i < positions.length; i += 3)
    if (positions[i + 1]! < 103) low.push([positions[i]!, positions[i + 2]!]);
  expect(low.length).toBeGreaterThan(0);
  expect(low.every(([x, z]) => Math.hypot(x! - 10, z! - 20) > 4.6)).toBe(true);
  const plan: PropPlacement[] = [{ kind: 'timingHut', x: 5, z: 8, yaw: 0 }];
  const cabins = buildTimingCabins(plan, () => 100);
  // Baked: one mesh per material, standing on the ground at the hut's spot.
  expect(cabins.group.children.length).toBeLessThanOrEqual(5);
  const bounds = new Box3().setFromObject(cabins.group);
  expect(bounds.min.y).toBeCloseTo(100, 1);
  expect(bounds.getCenter(new Vector3()).x).toBeCloseTo(5, 0);
  expect(bounds.getCenter(new Vector3()).z).toBeCloseTo(8, 0);
  const hut = new ObstacleColliderBuilder();
  addLanguageColliders(hut, plan, () => 100);
  expect(hut.build().indices.length).toBe(36);
  cabins.dispose();
});

it('Rapier blocks furniture walls and arch bases while keeping timing passages open', async () => {
  const { RapierPhysicsAdapter } = await import('../../../physics/RapierPhysicsAdapter');
  const physics = new RapierPhysicsAdapter({ x: 0, y: 0, z: 0 });
  await physics.init();
  try {
    const builder = new ObstacleColliderBuilder();
    addLanguageColliders(
      builder,
      [
        { kind: 'timingHut', x: 10, z: 0, yaw: 0 },
        { kind: 'startGate', x: 0, z: 0, yaw: 0 },
        { kind: 'finishArch', x: 25, z: 0, yaw: 0 },
      ],
      () => 0,
    );
    physics.createTrimeshCollider(builder.build());
    physics.step(1 / 60);
    expect(physics.raycast({ x: 10, y: 1, z: 4 }, { x: 0, y: 0, z: -1 }, 8)).not.toBeNull();
    expect(physics.raycast({ x: 0, y: 1, z: 4 }, { x: 0, y: 0, z: -1 }, 8)).toBeNull();
    // The gate's towers stand well apart: open at the old posts, solid at 8 m.
    expect(physics.raycast({ x: 5, y: 1, z: 4 }, { x: 0, y: 0, z: -1 }, 8)).toBeNull();
    expect(physics.raycast({ x: 8, y: 1, z: 4 }, { x: 0, y: 0, z: -1 }, 8)).not.toBeNull();
    expect(physics.raycast({ x: 25, y: 1, z: 4 }, { x: 0, y: 0, z: -1 }, 8)).toBeNull();
    expect(physics.raycast({ x: 32, y: 0.15, z: 4 }, { x: 0, y: 0, z: -1 }, 8)).not.toBeNull();
    // Open under the arch's banner, solid from it up.
    expect(physics.raycast({ x: 25, y: 4, z: 4 }, { x: 0, y: 0, z: -1 }, 8)).toBeNull();
    expect(physics.raycast({ x: 25, y: 7, z: 4 }, { x: 0, y: 0, z: -1 }, 8)).not.toBeNull();
  } finally {
    physics.dispose();
  }
});

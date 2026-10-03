import { describe, expect, it } from 'vitest';
import { roofSnow } from './roofSnow';
import { villageCollisionGeometry } from './pinepeakVillage';
import { VILLAGE_MODEL_SIZE } from './villageCollisionTemplates';
import { RapierPhysicsAdapter } from '../../../physics/RapierPhysicsAdapter';
import { FIXED_DT, GRAVITY } from '../../../simulation/config';

it('varies the snow depth, softens the crest and rolls the eave perimeter', () => {
  const geometry = roofSnow(30, 10.8, 16, 11.2, 1.3);
  try {
    const p = geometry.getAttribute('position');
    const n = geometry.getAttribute('normal');
    let minDepth = Infinity,
      maxDepth = -Infinity,
      rounded = 0;
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i),
        y = p.getY(i),
        z = p.getZ(i);
      expect(Number.isFinite(x + y + z)).toBe(true);
      expect(Math.hypot(n.getX(i), n.getY(i), n.getZ(i))).toBeCloseTo(1, 4);
      if (n.getY(i) > 0.5) {
        const depth = y - (22 - Math.abs(x) * 0.72);
        minDepth = Math.min(minDepth, depth);
        maxDepth = Math.max(maxDepth, depth);
      }
      if (Math.abs(x) > 16.1 && Math.abs(x) < 16.37) rounded++;
    }
    expect(maxDepth - minDepth).toBeGreaterThan(0.1);
    expect(rounded).toBeGreaterThan(20);
  } finally {
    geometry.dispose();
  }
});

describe('main lodge entrance', () => {
  it('stands as a wall behind its porch, clear of where the day ends', async () => {
    const size = VILLAGE_MODEL_SIZE.LODGE;
    const spec = {
      x: 0,
      z: 0,
      yaw: 0,
      width: size.width,
      depth: size.depth,
      floors: 3,
      wood: 0x7b4a2b,
      kind: 'lodge' as const,
    };
    const geometry = villageCollisionGeometry({
      spec,
      baseY: 0,
      footprint: { x: 0, y: 0, z: 0, yaw: 0, ...size },
    });
    const physics = new RapierPhysicsAdapter(GRAVITY);
    await physics.init();
    try {
      const positions = geometry.getAttribute('position');
      physics.createTrimeshCollider({
        positions: positions.array as Float32Array,
        indices: new Uint32Array(geometry.index!.array),
        querySurface: 'obstacle',
      });
      physics.step(FIXED_DT);
      const frontAt = (y: number, x = 0) =>
        30 - physics.raycast({ x, y, z: 30 }, { x: 0, y: 0, z: -1 }, 40)!.distance;
      // One straight face from the snow to past a rider's head, porch included…
      expect(frontAt(0.5)).toBeCloseTo(frontAt(4), 2);
      expect(frontAt(2, 10)).toBeCloseTo(frontAt(2), 2);
      expect(frontAt(2)).toBeGreaterThan(size.depth / 2);
      // …and short of the door mark, 16 m in front of the lodge's centre
      // (placeLodgeDoor), by more than the mark's own reach.
      expect(frontAt(2)).toBeLessThan(13);
    } finally {
      geometry.dispose();
      physics.dispose();
    }
  });
});

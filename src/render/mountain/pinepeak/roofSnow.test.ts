import { describe, expect, it } from 'vitest';
import { roofSnow } from './roofSnow';
import { villageCollisionGeometry } from './pinepeakVillage';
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
  it('has one canopy and a recessed leaf, with clear space over the door', async () => {
    const spec = {
      x: 0,
      z: 0,
      yaw: 0,
      width: 30,
      depth: 16,
      floors: 3,
      wood: 0x7b4a2b,
      kind: 'lodge' as const,
    };
    const geometry = villageCollisionGeometry({
      spec,
      baseY: 0,
      footprint: { x: 0, y: 0, z: 0, width: 30, depth: 16, yaw: 0, height: 11.2 },
    });
    const physics = new RapierPhysicsAdapter(GRAVITY);
    await physics.init();
    try {
      const positions = geometry.getAttribute('position');
      physics.createTrimeshCollider({
        positions: positions.array as Float32Array,
        indices: Uint32Array.from({ length: positions.count }, (_, i) => i),
        querySurface: 'obstacle',
      });
      physics.step(FIXED_DT);
      const frontAt = (y: number, x = 0) =>
        20 - physics.raycast({ x, y, z: 20 }, { x: 0, y: 0, z: -1 }, 30)!.distance;
      // Leaf sits behind jambs; the previous low canopy projected far out at y=3.4.
      expect(frontAt(2)).toBeLessThan(9.1);
      expect(frontAt(3.4)).toBeLessThan(9.3);
      expect(frontAt(4.95, -1.5)).toBeCloseTo(9.1, 2); // no balcony crossing the entrance
      expect(frontAt(4.28)).toBeCloseTo(9.235, 2); // header sign
      expect(frontAt(5.25)).toBeGreaterThan(9.5); // sole supported canopy
    } finally {
      geometry.dispose();
      physics.dispose();
    }
  });
});

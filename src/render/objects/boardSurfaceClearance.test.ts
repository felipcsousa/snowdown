import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { SnowboarderAvatar } from './SnowboarderAvatar';

const up = { x: 0, y: 1, z: 0 };
const forward = { x: 0, y: 0, z: -1 };
const right = { x: 1, y: 0, z: 0 };

function minDeckY(avatar: SnowboarderAvatar): number {
  avatar.object.updateWorldMatrix(true, true);
  const v = new THREE.Vector3();
  let min = Infinity;
  avatar.boardGroup.traverse((node) => {
    if (!(node instanceof THREE.Mesh)) return;
    const p = node.geometry.getAttribute('position');
    for (let i = 0; i < p.count; i++) {
      v.fromBufferAttribute(p, i).applyMatrix4(node.matrixWorld);
      min = Math.min(min, v.y);
    }
  });
  return min;
}

describe('drawn board surface contact', () => {
  it.each([-0.72, 0, 0.72])(
    'clears flat snow while banked at %s radians, including the tips',
    (lean) => {
      const avatar = new SnowboarderAvatar();
      try {
        avatar.setPose({ x: 0, y: 0.7, z: 0 }, right, up, forward, lean);
        const bodyY = avatar.object.position.y;
        const lift = avatar.clearBoardSurface((origin) => origin.y);
        expect(lift).toBeGreaterThan(0);
        expect(avatar.object.position.y).toBeCloseTo(bodyY + lift);
        expect(minDeckY(avatar)).toBeGreaterThan(0);
        // A new pose starts from the physical position; corrections never stack.
        avatar.setPose({ x: 0, y: 0.7, z: 0 }, right, up, forward, lean);
        expect(avatar.clearBoardSurface((origin) => origin.y)).toBeCloseTo(lift);
      } finally {
        avatar.dispose();
      }
    },
  );

  it('does not lift an already clear board or react to missing/non-finite hits', () => {
    const avatar = new SnowboarderAvatar();
    try {
      avatar.setPose({ x: 0, y: 1.1, z: 0 }, right, up, forward, 0);
      expect(avatar.clearBoardSurface((origin) => origin.y)).toBe(0);
      expect(avatar.clearBoardSurface(() => null)).toBe(0);
      expect(avatar.clearBoardSurface(() => NaN)).toBe(0);
      expect(avatar.object.position.y).toBe(1.1);
    } finally {
      avatar.dispose();
    }
  });
});

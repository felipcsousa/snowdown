import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { FENCE_SPAN_M, fenceMatrix } from './mountainLanguageMesh';
import type { PropPlacement } from './mountainLanguage';

/** Planar snowfield: 30% fall along +X, 10% along +Z, base at 200 m. */
const slope = (x: number, z: number) => 200 + 0.3 * x + 0.1 * z;
const flat = () => 10;

const at = (x: number, z: number, yaw: number): PropPlacement => ({ kind: 'fence', x, z, yaw });
const world = (m: THREE.Matrix4, x: number, y: number, z: number) =>
  new THREE.Vector3(x, y, z).applyMatrix4(m);

describe('rope-line segment pose (shear follows the slope, poles stay plumb)', () => {
  it('keeps the FENCE template contract: a 4 m span with the poles at the ends', () => {
    expect(FENCE_SPAN_M).toBe(4);
  });

  it('plants both end poles exactly on the snow, at any yaw', () => {
    for (const yaw of [0, 0.7, Math.PI / 2, -2.1]) {
      const p = at(50, -80, yaw);
      const m = fenceMatrix(p, slope);
      for (const s of [-FENCE_SPAN_M / 2, FENCE_SPAN_M / 2]) {
        const base = world(m, s, 0, 0);
        expect(base.y, `yaw ${yaw} pole ${s}`).toBeCloseTo(slope(base.x, base.z), 6);
      }
    }
  });

  it('shears instead of pitching: the poles stay plumb', () => {
    const m = fenceMatrix(at(50, -80, 0.7), slope);
    for (const s of [-FENCE_SPAN_M / 2, FENCE_SPAN_M / 2]) {
      const base = world(m, s, 0, 0);
      const top = world(m, s, 1.3, 0);
      expect(top.x).toBeCloseTo(base.x, 6);
      expect(top.z).toBeCloseTo(base.z, 6);
    }
  });

  it('carries the tape at its height above the snow along the whole span', () => {
    const m = fenceMatrix(at(50, -80, 0.7), slope);
    for (const s of [-2, -1, 0, 1, 2]) {
      const tape = world(m, s, 1.08, 0);
      expect(tape.y - slope(tape.x, tape.z)).toBeCloseTo(1.08, 6);
    }
  });

  it('degenerates to the plain placement on flat ground', () => {
    const p = at(50, -80, 0.7);
    const m = fenceMatrix(p, flat);
    const base = world(m, 2, 0, 0);
    expect(base.y).toBeCloseTo(10, 6);
    const centre = world(m, 0, 0, 0);
    expect(centre.x).toBeCloseTo(50, 6);
    expect(centre.z).toBeCloseTo(-80, 6);
  });
});

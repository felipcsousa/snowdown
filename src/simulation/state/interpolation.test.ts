import { describe, expect, it } from 'vitest';
import { lerp, lerpAngle, lerpVec3 } from './interpolation';

describe('interpolation', () => {
  it('lerp interpola linearmente', () => {
    expect(lerp(0, 10, 0.5)).toBe(5);
    expect(lerp(2, 4, 0)).toBe(2);
    expect(lerp(2, 4, 1)).toBe(4);
  });

  it('lerpVec3 escreve em out e não aloca', () => {
    const out = { x: 0, y: 0, z: 0 };
    const result = lerpVec3({ x: 0, y: 1, z: 2 }, { x: 10, y: 3, z: 4 }, 0.25, out);
    expect(result).toBe(out);
    expect(out).toEqual({ x: 2.5, y: 1.5, z: 2.5 });
  });

  it('lerpAngle usa o caminho curto através de ±π', () => {
    const mid = lerpAngle(3.1, -3.1, 0.5);
    expect(mid).toBeCloseTo(Math.PI, 3);
  });

  it('lerpAngle lida com intervalo contínuo', () => {
    expect(lerpAngle(0, 1, 0.5)).toBeCloseTo(0.5, 6);
    expect(lerpAngle(-0.1, 0.1, 0.5)).toBeCloseTo(0, 6);
  });
});

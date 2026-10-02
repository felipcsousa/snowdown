import { describe, expect, it } from 'vitest';
import {
  createSlidePath,
  remainingSlidePoints,
  sampleSlidePath,
  setSlidePath,
  type SlideSample,
} from './slidePath';

const out: SlideSample = { x: 0, z: 0, yaw: 0 };

describe('slidePath', () => {
  const path = createSlidePath();
  setSlidePath(path, [
    { x: 0, z: 0 },
    { x: 0, z: -10 },
    { x: 0, z: -10 },
    { x: 10, z: -10 },
  ]);

  it('measures the polyline and drops repeated points', () => {
    expect(path.length).toBe(20);
    expect(path.arcs).toEqual([0, 10, 20]);
  });

  it('samples position and heading by the share of length covered', () => {
    expect(sampleSlidePath(path, 0.25, out)).toMatchObject({ x: 0, z: -5 });
    expect(out.yaw).toBeCloseTo(0, 6); // −Z
    expect(sampleSlidePath(path, 0.75, out)).toMatchObject({ x: 5, z: -10 });
    expect(out.yaw).toBeCloseTo(Math.PI / 2, 6); // +X
    expect(sampleSlidePath(path, 2, out)).toMatchObject({ x: 10, z: -10 });
    expect(sampleSlidePath(path, -1, out)).toMatchObject({ x: 0, z: 0 });
  });

  it('lists the points still ahead', () => {
    expect(remainingSlidePoints(path, 0.2)).toEqual([
      { x: 0, z: -10 },
      { x: 10, z: -10 },
    ]);
    expect(remainingSlidePoints(path, 0.6)).toEqual([{ x: 10, z: -10 }]);
    expect(remainingSlidePoints(path, 1)).toEqual([]);
  });

  it('a single point is a path of no length', () => {
    const still = createSlidePath();
    setSlidePath(still, [{ x: 3, z: 4 }]);
    expect(still.length).toBe(0);
    expect(sampleSlidePath(still, 0.5, out)).toMatchObject({ x: 3, z: 4 });
  });
});

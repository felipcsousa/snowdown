import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { SnowTrail, trailAlpha, trailWidthM, type TrailSample } from './SnowTrail';

function sample(z: number, over: Partial<TrailSample> = {}): TrailSample {
  return {
    grounded: true,
    point: new THREE.Vector3(0, 0, z),
    normal: new THREE.Vector3(0, 1, 0),
    lateral: new THREE.Vector3(1, 0, 0),
    speedMs: 10,
    skid: 0,
    brake: 0,
    ...over,
  };
}

const drawn = (t: SnowTrail): number => t.mesh.geometry.drawRange.count;

describe('SnowTrail', () => {
  it('carve groove is thin, skid/brake scrape is wide', () => {
    expect(trailWidthM(0, 0)).toBeLessThan(0.25);
    expect(trailWidthM(1, 0)).toBeGreaterThan(1);
    expect(trailWidthM(0, 1)).toBeCloseTo(trailWidthM(1, 0));
  });

  it('fades out with age', () => {
    expect(trailAlpha(0, 0, 0)).toBeGreaterThan(0.3);
    expect(trailAlpha(0, 0, 7)).toBeLessThan(trailAlpha(0, 0, 0));
    expect(trailAlpha(0, 0, 60)).toBe(0);
  });

  it('cuts a wider, deeper trench in loose snow', () => {
    expect(trailWidthM(0, 0, 1)).toBeGreaterThan(trailWidthM(0, 0));
    expect(trailAlpha(0, 0, 0, 1)).toBeGreaterThan(trailAlpha(0, 0, 0));
    // A full scrape is as wide as the board either way.
    expect(trailWidthM(1, 0, 1)).toBeCloseTo(trailWidthM(1, 0));
  });

  it('falling snow fills the tracks in faster', () => {
    const alphaAfter = (snowfall: number): number => {
      const trail = new SnowTrail();
      trail.setSnowfall(snowfall);
      trail.update(1 / 60, sample(0));
      for (let i = 0; i < 300; i++) trail.update(1 / 60, null);
      const alpha = trail.mesh.geometry.getAttribute('aAlpha').getX(0);
      trail.dispose();
      return alpha;
    };
    expect(alphaAfter(1)).toBeLessThan(alphaAfter(0));
  });

  it('lays quads along travel and breaks when airborne', () => {
    const trail = new SnowTrail();
    for (let i = 0; i < 20; i++) trail.update(1 / 60, sample(-i * 0.3));
    const riding = drawn(trail);
    expect(riding).toBe(19 * 6);
    // airborne: nothing new, and the next landing starts a fresh strip
    trail.update(1 / 60, sample(-7, { grounded: false }));
    trail.update(1 / 60, sample(-8));
    expect(drawn(trail)).toBe(riding);
    trail.update(1 / 60, sample(-8.3));
    expect(drawn(trail)).toBe(riding + 6);
    trail.dispose();
  });

  it('a teleport-sized jump never bridges the ribbon', () => {
    const trail = new SnowTrail();
    trail.update(1 / 60, sample(0));
    trail.update(1 / 60, sample(-0.3));
    trail.update(1 / 60, sample(-50));
    expect(drawn(trail)).toBe(6);
    trail.dispose();
  });
});

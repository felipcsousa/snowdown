import { describe, expect, it } from 'vitest';
import { SOCIAL_FRAMING, socialScales, socialTarget, springStep } from './cameraTuning';

const base = { speedKmh: 0, onFoot: false, boarding: false, onLift: false, grounded: true };

describe('social framing blend', () => {
  it('is full when slow, off at speed, smooth in between', () => {
    expect(socialTarget(base)).toBe(1);
    expect(socialTarget({ ...base, speedKmh: 40 })).toBe(0);
    let prev = 1;
    for (let k = 10; k <= 18; k += 1) {
      const v = socialTarget({ ...base, speedKmh: k });
      expect(v).toBeLessThanOrEqual(prev);
      prev = v;
    }
  });
  it('on foot and boarding force full; lift ride and airtime force zero', () => {
    expect(socialTarget({ ...base, speedKmh: 30, onFoot: true })).toBe(1);
    expect(socialTarget({ ...base, speedKmh: 30, boarding: true })).toBe(1);
    expect(socialTarget({ ...base, onLift: true })).toBe(0);
    expect(socialTarget({ ...base, grounded: false })).toBe(0);
  });
  it('scales are identity at 0 and tighter/lower/narrower at 1', () => {
    const z = socialScales(0);
    expect([z.dist, z.height, z.fovDeg + 0]).toEqual([1, 1, 0]);
    const s = socialScales(1);
    expect(s.dist).toBeLessThan(1);
    expect(s.height).toBeLessThan(s.dist);
    expect(s.fovDeg).toBeLessThan(-5);
    expect(socialScales(5)).toEqual(s);
  });
  it('critically damped transition never overshoots', () => {
    let v = 0;
    let vel = 0;
    for (let i = 0; i < 240; i++) {
      const r = springStep(v, vel, 1, SOCIAL_FRAMING.stiffness, 1, 1 / 60);
      v = r.value;
      vel = r.velocity;
      expect(v).toBeLessThanOrEqual(1.001);
    }
    expect(v).toBeGreaterThan(0.99);
  });
});

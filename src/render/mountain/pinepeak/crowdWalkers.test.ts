import { describe, expect, it } from 'vitest';
import { strollStep, type StrollState } from './crowdWalkers';

/** A 20 m stroll line with stops at 10 and 20. */
const STOPS = [10, 20];
const CRUISE = 1.4;
const DT = 1 / 30;

const stroll = (over: Partial<StrollState> = {}): StrollState => ({
  s: 0,
  heading: 1,
  speed: 0,
  dwell: 0,
  ...over,
});

/** Steps until `until` says stop (a cap on the steps, not the time). */
const run = (walk: StrollState, until: (walk: StrollState) => boolean, roll = 0.5): number => {
  for (let n = 0; n < 60 * 30; n++) {
    strollStep(walk, STOPS, 20, CRUISE, DT, roll);
    if (until(walk)) return n;
  }
  return -1;
};

describe('strollStep', () => {
  it('eases up to a cruise instead of stepping off at full speed', () => {
    const walk = stroll();
    // The step eases the speed after moving: from a standstill the first
    // step covers no ground yet.
    strollStep(walk, STOPS, 20, CRUISE, DT, 0.5);
    expect(walk.s).toBe(0);
    expect(walk.speed).toBeGreaterThan(0);
    expect(walk.speed).toBeLessThan(CRUISE);
    const eased = walk.speed;
    strollStep(walk, STOPS, 20, CRUISE, DT, 0.5);
    expect(walk.s).toBeCloseTo(eased * DT, 6);
  });

  it('never rides past the first stop: it draws to a halt there and dwells', () => {
    const walk = stroll();
    const steps = run(walk, (w) => w.dwell > 0);
    expect(steps).toBeGreaterThan(0);
    expect(walk.s).toBeCloseTo(10, 6);
    expect(walk.speed).toBeLessThan(CRUISE);
    // The dwell comes from the roll: 3.5 s + half the span.
    expect(walk.dwell).toBeCloseTo(3.5 + 0.5 * 4.5, 6);
  });

  it('stands still while it dwells, then walks on', () => {
    const walk = stroll({ s: 10, dwell: 1, speed: 0.4 });
    const before = walk.s;
    strollStep(walk, STOPS, 20, CRUISE, DT, 0.5);
    expect(walk.s).toBe(before);
    expect(walk.dwell).toBeCloseTo(1 - DT, 6);
    // Speed bleeds off toward a standstill while waiting.
    expect(walk.speed).toBeLessThan(0.4);
  });

  it('the dwell length follows the roll drawn for the stop', () => {
    const soon = stroll();
    run(soon, (w) => w.dwell > 0, 0);
    expect(soon.dwell).toBeCloseTo(3.5, 6);
    const late = stroll();
    run(late, (w) => w.dwell > 0, 1 - 1e-9);
    expect(late.dwell).toBeCloseTo(8, 5);
  });

  it('turns round at the far end of the line and walks back', () => {
    const walk = stroll({ s: 19.99, speed: CRUISE });
    const steps = run(walk, (w) => w.heading === -1);
    expect(steps).toBeGreaterThanOrEqual(0);
    expect(walk.s).toBeCloseTo(20, 6);
    expect(walk.dwell).toBeGreaterThan(0);
  });

  it('turns round again at the start, so the round trip loops forever', () => {
    const walk = stroll({ s: 0.005, heading: -1, speed: CRUISE });
    const steps = run(walk, (w) => w.heading === 1);
    expect(steps).toBeGreaterThanOrEqual(0);
    expect(walk.s).toBeCloseTo(0, 6);
  });

  it('stays on the line no matter how long it walks', () => {
    const walk = stroll();
    for (let n = 0; n < 60 * 60 * 10; n++) {
      strollStep(walk, STOPS, 20, CRUISE, DT, (n % 7) / 7);
      expect(walk.s).toBeGreaterThanOrEqual(0);
      expect(walk.s).toBeLessThanOrEqual(20);
    }
  });
});

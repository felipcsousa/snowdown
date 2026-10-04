import { describe, expect, it } from 'vitest';
import { DRIFT_SEC, DRIFT_SHARE, rideTimeLapse, SkyDrift } from './skyDrift';

const DT = 1 / 60;

describe('SkyDrift', () => {
  it('creeps toward the next chair while the rider is out, and stops short of it', () => {
    const drift = new SkyDrift();
    drift.advance(DT, 0.5, false);
    expect(drift.at(0.5, 0.5, 0.75)).toBe(0.5);
    let before = 0.5;
    for (let t = 0; t < DRIFT_SEC * 2; t += DT) {
      drift.advance(DT, 0.5, true);
      const now = drift.at(0.5, 0.5, 0.75);
      expect(now).toBeGreaterThanOrEqual(before);
      before = now;
    }
    expect(before).toBeCloseTo(0.5 + 0.25 * DRIFT_SHARE, 6);
  });

  it('stands still while the rider is not out on the mountain', () => {
    const drift = new SkyDrift();
    for (let i = 0; i < 600; i++) drift.advance(DT, 0.5, false);
    expect(drift.at(0.5, 0.5, 0.75)).toBe(0.5);
  });

  it('hands over to the lift without a step back or a jump', () => {
    const drift = new SkyDrift();
    for (let t = 0; t < DRIFT_SEC; t += DT) drift.advance(DT, 0.5, true);
    const drifted = drift.at(0.5, 0.5, 0.75);
    // The ride up: the light catches up with the sky, then leads it.
    expect(drift.at(0.55, 0.5, 0.75)).toBe(drifted);
    expect(drift.at(0.74, 0.5, 0.75)).toBe(0.74);
    expect(drift.at(0.75, 0.5, 0.75)).toBe(0.75);
    // The chair is spent: a new step starts exactly where the ride ended.
    drift.advance(DT, 0.75, false);
    expect(drift.at(0.75, 0.75, 1)).toBe(0.75);
  });

  it('has nowhere to go once the day is over', () => {
    const drift = new SkyDrift();
    for (let t = 0; t < DRIFT_SEC; t += DT) drift.advance(DT, 1, true);
    expect(drift.at(1, 1, 1)).toBe(1);
  });
});

describe('rideTimeLapse', () => {
  it('is still at both stations and full in between', () => {
    expect(rideTimeLapse(0)).toBe(0);
    expect(rideTimeLapse(1)).toBe(0);
    expect(rideTimeLapse(0.5)).toBe(1);
    expect(rideTimeLapse(0.1)).toBeGreaterThan(0);
    expect(rideTimeLapse(0.1)).toBeLessThan(1);
  });
});

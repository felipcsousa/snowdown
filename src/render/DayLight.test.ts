import { describe, expect, it } from 'vitest';
import { DayLight, type DayLightTarget } from './DayLight';
import {
  blendTimeOfDay,
  overcastTimeOfDay,
  timeOfDayAt,
  timeOfDayById,
  timeOfDayPinned,
} from './timeOfDay';

/** Records every light applied and every environment bake asked for. */
function recorder(): DayLightTarget & { lights: number[]; bakes: number[] } {
  const lights: number[] = [];
  const bakes: number[] = [];
  return {
    lights,
    bakes,
    setTimeOfDay(tod, environment) {
      lights.push(tod.sunDir.y);
      if (environment) bakes.push(environment.sunDir.y);
    },
  };
}

const sunY = (fraction: number): number => timeOfDayAt(fraction).sunDir.y;
const DT = 1 / 60;

describe('timeOfDayAt', () => {
  it('opens on the morning preset, holds noon, ends on golden hour', () => {
    expect(timeOfDayAt(0)).toBe(timeOfDayById('morning'));
    expect(timeOfDayAt(0.5)).toBe(timeOfDayById('day'));
    expect(timeOfDayAt(1)).toBe(timeOfDayById('golden'));
    expect(timeOfDayAt(7)).toBe(timeOfDayById('golden'));
  });

  it('blends in between with a unit sun direction', () => {
    const mid = blendTimeOfDay(timeOfDayById('day'), timeOfDayById('golden'), 0.5);
    expect(mid.sunDir.length()).toBeCloseTo(1, 6);
    expect(mid.exposureScale).toBeCloseTo(1.025, 6);
    expect(mid.id).toBe('golden');
  });

  it('only #golden / #morning pin the light', () => {
    expect(timeOfDayPinned('#simple')).toBe(false);
    expect(timeOfDayPinned('#simple#golden')).toBe(true);
    expect(timeOfDayPinned('#morning')).toBe(true);
  });
});

describe('DayLight', () => {
  it('starts on the day’s hour with its environment baked', () => {
    const target = recorder();
    new DayLight(target, 1);
    expect(target.lights).toEqual([sunY(1)]);
    expect(target.bakes).toEqual([sunY(1)]);
  });

  it('does nothing while the day stands still', () => {
    const target = recorder();
    const light = new DayLight(target, 0.5);
    for (let i = 0; i < 600; i++) light.update(DT, 0.5, null, 2 / 3);
    expect(target.lights).toHaveLength(1);
  });

  it('follows a lift ride to the next hour, baking once mid-ride', () => {
    const target = recorder();
    const light = new DayLight(target, 0);
    for (let p = 0; p <= 1; p += 0.01) light.update(DT, 0, Math.min(1, p), 1 / 6);
    light.update(DT, 0, 1, 1 / 6);
    expect(target.lights[target.lights.length - 1]).toBeCloseTo(sunY(1 / 6), 6);
    expect(target.bakes).toEqual([sunY(0), sunY(1 / 6)]);
    // The ride ended and the clock caught up: nothing left to do.
    const applied = target.lights.length;
    for (let i = 0; i < 600; i++) light.update(DT, 1 / 6, null, 2 / 6);
    expect(target.lights).toHaveLength(applied);
    expect(target.bakes).toHaveLength(2);
  });

  it('a skipped ride still lands on the hour, baked', () => {
    const target = recorder();
    const light = new DayLight(target, 0);
    light.update(DT, 0, 0.02, 1 / 6);
    light.update(DT, 0, 0.99, 1 / 6);
    light.update(DT, 1 / 6, null, 2 / 6);
    expect(target.lights[target.lights.length - 1]).toBeCloseTo(sunY(1 / 6), 6);
    expect(target.bakes).toEqual([sunY(0), sunY(1 / 6)]);
  });

  it('a cut bakes at once and eases the light after it', () => {
    const target = recorder();
    const light = new DayLight(target, 1);
    light.cutTo(0);
    expect(target.bakes).toEqual([sunY(1), sunY(0)]);
    expect(target.lights[target.lights.length - 1]).toBe(sunY(1));
    for (let i = 0; i < 600; i++) light.update(DT, 0, null, 1 / 6);
    expect(target.lights[target.lights.length - 1]).toBe(sunY(0));
    expect(target.bakes).toHaveLength(2);
  });

  it('a change off the lift eases and bakes when it settles', () => {
    const target = recorder();
    const light = new DayLight(target, 0);
    light.update(DT, 1 / 6, null, 2 / 6);
    expect(target.bakes).toHaveLength(1);
    for (let i = 0; i < 600; i++) light.update(DT, 1 / 6, null, 2 / 6);
    expect(target.lights[target.lights.length - 1]).toBeCloseTo(sunY(1 / 6), 6);
    expect(target.bakes).toEqual([sunY(0), sunY(1 / 6)]);
  });
});

describe('DayLight weather', () => {
  it('an overcast day dims the sun and closes the sky, at any hour', () => {
    for (const f of [0, 0.5, 1]) {
      const open = timeOfDayAt(f);
      const closed = overcastTimeOfDay(open, 1);
      expect(closed.sunScale).toBeLessThan(open.sunScale * 0.5);
      expect(closed.hemiScale).toBeGreaterThan(open.hemiScale);
      expect(closed.zenith).not.toBe(open.zenith);
      expect(closed.sunDir).toBe(open.sunDir);
    }
    expect(overcastTimeOfDay(timeOfDayAt(0.5), 0)).toBe(timeOfDayAt(0.5));
  });

  it('a change of weather is a cut: one bake, no drift', () => {
    const target = recorder();
    const light = new DayLight(target, 0.5, 0);
    light.setOvercast(1);
    light.setOvercast(1);
    expect(target.bakes).toHaveLength(2);
    expect(target.lights).toHaveLength(2);
    for (let i = 0; i < 300; i++) light.update(DT, 0.5, null, 4 / 6);
    expect(target.lights).toHaveLength(2);
  });
});

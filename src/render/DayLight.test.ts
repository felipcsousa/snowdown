import { describe, expect, it } from 'vitest';
import { DayLight, type DayLightTarget } from './DayLight';
import {
  blendTimeOfDay,
  hazedTimeOfDay,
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
    setTimeOfDay(tod) {
      lights.push(tod.sunDir.y);
    },
    bakeEnvironment(tod) {
      bakes.push(tod.sunDir.y);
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

  it('pin applies the look at once and holds the schedule', () => {
    const target = recorder();
    const light = new DayLight(target, 0.5);
    const golden = timeOfDayById('golden');
    light.pin(golden);
    // The pinned preset is on screen and its environment baked, in one step.
    expect(target.lights[target.lights.length - 1]).toBe(golden.sunDir.y);
    expect(target.bakes).toEqual([sunY(0.5), golden.sunDir.y]);
    // The day's clock may run on: nothing else is applied while pinned.
    const applied = target.lights.length;
    for (let i = 0; i < 600; i++) light.update(DT, 0.99, null, 2 / 3);
    expect(target.lights).toHaveLength(applied);
    expect(target.bakes).toHaveLength(2);
  });

  it('after a pin, a ride eases from the pinned look, not a stale hour', () => {
    const target = recorder();
    const light = new DayLight(target, 0.5);
    light.pin(timeOfDayById('golden'));
    // The ride's first applied frame still reads (almost) golden — the pin
    // re-anchored `shown`; the stale 0.5 hour would show as the day look.
    light.update(DT, 0.5, 0.02, 1 / 6);
    const eased = target.lights[target.lights.length - 1]!;
    expect(eased).toBeCloseTo(sunY(1), 2);
    expect(Math.abs(eased - sunY(0.5))).toBeGreaterThan(0.05);
    // The ride still lands on its hour, baked once mid-ride.
    for (let p = 0.04; p <= 1; p += 0.02) light.update(DT, 0.5, Math.min(1, p), 1 / 6);
    light.update(DT, 1 / 6, 1, 1 / 6);
    expect(target.lights[target.lights.length - 1]).toBeCloseTo(sunY(1 / 6), 6);
    expect(target.bakes).toEqual([sunY(0.5), timeOfDayById('golden').sunDir.y, sunY(1 / 6)]);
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

describe('a sky that changes through the day', () => {
  /** Clear until noon, closed by the last chair; the air thickens with it. */
  const closing = (f: number): { overcast: number; haze: number } => ({
    overcast: Math.max(0, f - 0.5) * 2,
    haze: Math.max(0, f - 0.5),
  });

  it('reads the cover at the point of the day on screen', () => {
    const lights: number[] = [];
    const target: DayLightTarget = {
      setTimeOfDay: (tod) => lights.push(tod.sunGlow),
      bakeEnvironment: () => {},
    };
    const light = new DayLight(target, 0.5, closing);
    expect(lights.at(-1)).toBe(1);
    // A chair ride into the afternoon: the sun's disc sinks into the cloud
    // step by step, with the light — never in one cut.
    for (let i = 1; i <= 20; i++) light.update(DT, 0.5, i / 20, 1);
    expect(light.shownFraction).toBe(1);
    expect(lights.at(-1)).toBe(0);
    for (let i = 1; i < lights.length; i++) {
      expect(lights[i]!).toBeLessThanOrEqual(lights[i - 1]!);
      expect(lights[i - 1]! - lights[i]!).toBeLessThan(0.35);
    }
  });

  it('thick air pulls the sky into the colour of the fog', () => {
    const clear = timeOfDayAt(0.5);
    const hazed = hazedTimeOfDay(clear, 1);
    expect(hazedTimeOfDay(clear, 0)).toBe(clear);
    expect(hazed.horizon).toBe(clear.horizon);
    expect(hazed.zenith).not.toBe(clear.zenith);
    expect(hazed.sunGlow).toBe(0);
  });
});

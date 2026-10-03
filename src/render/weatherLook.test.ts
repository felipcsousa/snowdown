import { describe, expect, it } from 'vitest';
import type { WeatherMoment } from '../simulation/game/WeatherDay';
import { hazedFogRange, weatherLook } from './weatherLook';

const still: WeatherMoment = { cover: 0, snowfall: 0, wind: 0, mist: 0, fresh: 0, powder: 0.15 };

describe('weatherLook', () => {
  it('keeps a few stray flakes under a clear sky and fills the air in a squall', () => {
    const clear = weatherLook(still);
    const squall = weatherLook({ ...still, cover: 1, snowfall: 1 });
    expect(clear.snow).toBeGreaterThan(0);
    expect(clear.snow).toBeLessThan(0.1);
    expect(squall.snow).toBe(1);
    expect(squall.fallMs).toBeGreaterThan(clear.fallMs);
    expect(squall.haze).toBeGreaterThan(0.8);
    expect(clear.haze).toBe(0);
  });

  it('lifts snow off the ground only in a real wind, and only loose snow', () => {
    expect(weatherLook({ ...still, wind: 0.2, powder: 1 }).drift).toBe(0);
    const gale = weatherLook({ ...still, wind: 0.9, powder: 1 }).drift;
    expect(gale).toBe(1);
    expect(weatherLook({ ...still, wind: 0.9, powder: 0 }).drift).toBeLessThan(gale);
  });
});

describe('hazedFogRange', () => {
  it('leaves the clear-day range alone and closes down to a squall', () => {
    expect(hazedFogRange(1100, 7800, 0)).toEqual({ near: 1100, far: 7800 });
    const closed = hazedFogRange(1100, 7800, 1);
    expect(closed.near).toBeCloseTo(30, 6);
    expect(closed.far).toBeCloseTo(650, 6);
    const half = hazedFogRange(1100, 7800, 0.5);
    expect(half.far).toBeLessThan(7800 / 2);
    expect(half.far).toBeGreaterThan(650);
    expect(half.near).toBeLessThan(half.far);
  });
});

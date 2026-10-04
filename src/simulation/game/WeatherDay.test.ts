import { describe, expect, it } from 'vitest';
import { weatherFor } from './Weather';
import { dayArcLabel, momentLabel, weatherMoment, type WeatherMoment } from './WeatherDay';

const FIELDS = ['cover', 'snowfall', 'wind', 'mist', 'fresh', 'powder'] as const;

/** The first day of each kind of weather for a seed. */
function dayOf(seed: number, weather: string): number {
  for (let day = 2; day < 200; day++) if (weatherFor(seed, day) === weather) return day;
  throw new Error(`no ${weather} day`);
}

describe('weatherMoment', () => {
  it('is the same on a reload and stays inside 0..1', () => {
    for (const seed of [1, 7, 12345]) {
      for (let day = 1; day <= 30; day++) {
        for (const f of [0, 0.13, 0.5, 0.77, 1]) {
          const moment = weatherMoment(seed, day, f);
          expect(weatherMoment(seed, day, f)).toEqual(moment);
          for (const field of FIELDS) {
            expect(moment[field]).toBeGreaterThanOrEqual(0);
            expect(moment[field]).toBeLessThanOrEqual(1);
          }
        }
      }
    }
  });

  it('moves without a jump between chairs', () => {
    for (let day = 1; day <= 30; day++) {
      let before = weatherMoment(3, day, 0);
      for (let i = 1; i <= 600; i++) {
        const now = weatherMoment(3, day, i / 600);
        for (const field of FIELDS) expect(Math.abs(now[field] - before[field])).toBeLessThan(0.02);
        before = now;
      }
    }
  });

  it('meets the mountain under a clear, still sky on the first day', () => {
    for (const seed of [1, 2, 3]) {
      const noon = weatherMoment(seed, 1, 0.5);
      expect(noon.cover).toBeLessThan(0.1);
      expect(noon.snowfall).toBe(0);
      expect(noon.mist).toBe(0);
    }
  });

  it('keeps the day its name promises', () => {
    const seed = 9;
    const mean = (day: number, field: keyof WeatherMoment): number => {
      let sum = 0;
      for (let i = 0; i <= 20; i++) sum += weatherMoment(seed, day, i / 20)[field];
      return sum / 21;
    };
    const clear = dayOf(seed, 'clear');
    const snow = dayOf(seed, 'snow');
    const powder = dayOf(seed, 'powder');
    expect(mean(clear, 'snowfall')).toBe(0);
    expect(mean(clear, 'cover')).toBeLessThan(0.4);
    expect(mean(snow, 'snowfall')).toBeGreaterThan(0.4);
    expect(mean(snow, 'cover')).toBeGreaterThan(0.8);
    expect(mean(dayOf(seed, 'cloudy'), 'cover')).toBeGreaterThan(0.5);
    expect(mean(powder, 'snowfall')).toBe(0);
    expect(weatherMoment(seed, powder, 0).powder).toBe(1);
  });

  it('lays new snow on the pistes only while it snows, and never takes it back', () => {
    const seed = 9;
    const snow = dayOf(seed, 'snow');
    expect(weatherMoment(seed, snow, 0).fresh).toBe(0);
    let before = 0;
    for (let i = 0; i <= 60; i++) {
      const fresh = weatherMoment(seed, snow, i / 60).fresh;
      expect(fresh).toBeGreaterThanOrEqual(before);
      before = fresh;
    }
    expect(before).toBeGreaterThan(0.8);
    expect(weatherMoment(seed, dayOf(seed, 'clear'), 1).fresh).toBe(0);
    // A powder morning is groomed overnight: deep off the piste, clean on it.
    const powder = dayOf(seed, 'powder');
    expect(weatherMoment(seed, powder, 0).fresh).toBe(0);
    expect(weatherMoment(seed, powder, 1).powder).toBeLessThan(1);
  });
});

describe('momentLabel', () => {
  const still: WeatherMoment = { cover: 0, snowfall: 0, wind: 0, mist: 0, fresh: 0, powder: 0 };

  it('names the sky by what is most in the way', () => {
    expect(momentLabel(still)).toBe('céu limpo');
    expect(momentLabel({ ...still, mist: 0.6 })).toBe('neblina no vale');
    expect(momentLabel({ ...still, cover: 0.4 })).toBe('sol entre nuvens');
    expect(momentLabel({ ...still, cover: 0.9 })).toBe('nublado');
    expect(momentLabel({ ...still, cover: 1, snowfall: 0.3 })).toBe('nevando');
    expect(momentLabel({ ...still, cover: 1, snowfall: 0.9, wind: 0.8 })).toBe(
      'nevando forte com vento',
    );
  });
});

describe('dayArcLabel', () => {
  it('speaks only when the day changes', () => {
    let changing = 0;
    for (let day = 1; day <= 60; day++) {
      const label = dayArcLabel(5, day);
      if (label === null) continue;
      changing += 1;
      expect(label).toMatch(/^manhã: .+, tarde: .+$/);
    }
    expect(changing).toBeGreaterThan(5);
    expect(changing).toBeLessThan(60);
  });
});

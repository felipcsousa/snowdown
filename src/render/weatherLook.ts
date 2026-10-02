import type { Weather } from '../simulation/game/Weather';

/**
 * How a day's weather shows (presentation only). The light carries the
 * weather in every quality tier; the falling snow is extra where it exists
 * (it is off in the Desempenho tier).
 */
export interface WeatherLook {
  /** 0..1 of the snowfall's flakes in the air. */
  snow: number;
  /** Fall speed of the flakes (m/s). */
  fallMs: number;
  /** 0..1: how far the sky closes and the sun dims. */
  overcast: number;
}

const LOOKS: Record<Weather, WeatherLook> = {
  clear: { snow: 0.12, fallMs: 1.1, overcast: 0 },
  powder: { snow: 0.3, fallMs: 1.0, overcast: 0 },
  cloudy: { snow: 0.2, fallMs: 1.3, overcast: 0.65 },
  snow: { snow: 1, fallMs: 1.7, overcast: 1 },
};

export function weatherLook(weather: Weather): WeatherLook {
  return LOOKS[weather];
}

import type { WeatherMoment } from '../simulation/game/WeatherDay';

/**
 * How a moment of weather shows (presentation only). The light and the fog
 * carry the weather in every quality tier; the Desempenho tier draws fewer
 * flakes and no crystal glints.
 */
export interface WeatherLook {
  /** 0..1 of the snowfall's flakes in the air. */
  snow: number;
  /** Fall speed of the flakes (m/s). */
  fallMs: number;
  /** × the flakes' size: a squall falls in fat flakes. */
  flakeScale: number;
  /** 0..1: how far the sky closes and the sun dims. */
  overcast: number;
  /** Wind along the ground (m/s). */
  windMs: number;
  /** 0..1: wind strong enough to lift loose snow off the ground. */
  drift: number;
  /** 0..1: how far the air closes in (0 = the clear-day fog range). */
  haze: number;
  /** 0..1: new snow lying over the groomed pistes. */
  fresh: number;
  /** 0..1: loose snow off the pistes. */
  powder: number;
}

/** Stray flakes in the air under any sky, and the "diamond dust" a cold
 *  powder morning adds to them. */
const STRAY_FLAKES = 0.06;
const DIAMOND_DUST = 0.1;

export function weatherLook(moment: WeatherMoment): WeatherLook {
  const dust = DIAMOND_DUST * moment.powder * (1 - moment.cover);
  return {
    snow: Math.min(1, STRAY_FLAKES + dust + moment.snowfall * (1 - STRAY_FLAKES)),
    fallMs: 1 + 0.8 * moment.snowfall,
    flakeScale: 1 + 0.5 * moment.snowfall,
    overcast: moment.cover,
    windMs: 1.2 + 9 * moment.wind,
    // Still air leaves the snow lying; it takes a breeze to move it, and
    // there must be loose snow to move.
    drift:
      smooth((moment.wind - 0.3) / 0.5) *
      Math.min(1, 0.35 + Math.max(moment.powder, moment.fresh, moment.snowfall)),
    haze: Math.min(1, Math.max(moment.mist * 0.45, moment.snowfall * 0.9)),
    fresh: moment.fresh,
    powder: moment.powder,
  };
}

function smooth(t: number): number {
  const c = Math.max(0, Math.min(1, t));
  return c * c * (3 - 2 * c);
}

/** Fog range of the clearest air a squall closes it down to (m). */
const CLOSED_FOG_NEAR = 30;
const CLOSED_FOG_FAR = 650;

/**
 * The fog range under `haze`, from the mountain's clear-day range. Geometric,
 * like visibility itself: the first tenths of haze cost kilometres, the last
 * ones only metres.
 */
export function hazedFogRange(
  clearNear: number,
  clearFar: number,
  haze: number,
): { near: number; far: number } {
  const h = Math.max(0, Math.min(1, haze));
  return {
    near: clearNear * Math.pow(CLOSED_FOG_NEAR / clearNear, h),
    far: clearFar * Math.pow(CLOSED_FOG_FAR / clearFar, h),
  };
}

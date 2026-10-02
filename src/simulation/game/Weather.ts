import { Rng } from '../Rng';

/**
 * The day's weather, drawn from the profile's seed and the day number — the
 * same day always has the same weather, so reloading never rerolls it and
 * tomorrow's forecast is simply tomorrow's weather. Weather changes what is
 * worth doing (and how the mountain looks), never the board's physics: timed
 * runs stay comparable.
 */
export type Weather = 'clear' | 'cloudy' | 'snow' | 'powder';

export const WEATHER_INFO: Record<Weather, { label: string; headline: string }> = {
  clear: { label: 'céu limpo', headline: 'dia de recorde' },
  cloudy: { label: 'nublado', headline: 'dia de manobras' },
  snow: { label: 'nevando', headline: 'dia de linhas limpas' },
  powder: { label: 'neve fresca', headline: 'dia de fora de pista' },
};

/** The sky's own draw for a day, before yesterday's snow is considered. */
function sky(seed: number, day: number): 'clear' | 'cloudy' | 'snow' {
  // The first day is always clear: the mountain is met in its best light.
  if (day <= 1) return 'clear';
  const roll = new Rng((seed ^ Math.imul(day, 0x9e3779b1)) >>> 0).next();
  return roll < 0.5 ? 'clear' : roll < 0.75 ? 'cloudy' : 'snow';
}

export function weatherFor(seed: number, day: number): Weather {
  const today = sky(seed, day);
  // A clear morning after a day of snow is a powder day.
  if (today === 'clear' && sky(seed, day - 1) === 'snow') return 'powder';
  return today;
}

import { dayRng } from '../Rng';
import { CHAIRS_PER_DAY } from './VacationClock';
import { weatherFor, type Weather } from './Weather';

/**
 * The day's weather as it moves. `Weather` names the day (and picks its
 * event); this is how that day unfolds between the first chair and the last:
 * cloud closing in, a squall passing, the morning mist burning off, the wind
 * picking up. Like the light, it moves with the chairs — never with minutes —
 * and it is drawn from the profile's seed and the day number, so a reload
 * shows the same sky. Presentation reads it; the board's physics never does.
 */
export interface WeatherMoment {
  /** 0..1: how closed the sky is. */
  cover: number;
  /** 0..1: snow falling (0 = none, 1 = a heavy squall). */
  snowfall: number;
  /** 0..1: wind (above ~0.5 it lifts the loose snow off the ground). */
  wind: number;
  /** 0..1: cold haze pooled low (the morning's mist). */
  mist: number;
  /** 0..1: new snow lying on the groomed pistes since the cats passed. */
  fresh: number;
  /** 0..1: loose snow off the pistes. */
  powder: number;
}

/** One value per chair of the day, first light to golden hour. */
const KEYS = CHAIRS_PER_DAY;
type Track = readonly number[];
interface Arc {
  cover: Track;
  snowfall: Track;
  wind: Track;
  mist: Track;
}

const NONE: Track = Array.from({ length: KEYS }, () => 0);

/** The ways each kind of day can go. The first is the plain one. */
const ARCS: Record<Weather, readonly Arc[]> = {
  clear: [
    // Bluebird: the valley's mist is gone by the second chair.
    {
      cover: [0.05, 0, 0, 0, 0.05, 0.1, 0.1],
      snowfall: NONE,
      wind: [0.1, 0.15, 0.2, 0.25, 0.25, 0.2, 0.15],
      mist: [0.55, 0.25, 0, 0, 0, 0, 0],
    },
    // Cloud builds through the afternoon: a sunset with a sky to light.
    {
      cover: [0, 0, 0.05, 0.15, 0.3, 0.45, 0.5],
      snowfall: NONE,
      wind: [0.1, 0.15, 0.25, 0.35, 0.45, 0.5, 0.45],
      mist: [0.3, 0.1, 0, 0, 0, 0, 0],
    },
    // A veiled morning that opens up.
    {
      cover: [0.6, 0.45, 0.2, 0.05, 0, 0, 0.05],
      snowfall: NONE,
      wind: [0.3, 0.3, 0.25, 0.2, 0.15, 0.15, 0.1],
      mist: [0.7, 0.5, 0.2, 0, 0, 0, 0],
    },
  ],
  cloudy: [
    // Sun through the breaks around midday.
    {
      cover: [0.75, 0.8, 0.55, 0.4, 0.6, 0.8, 0.7],
      snowfall: [0.1, 0.15, 0, 0, 0, 0.15, 0.1],
      wind: [0.35, 0.4, 0.45, 0.5, 0.55, 0.5, 0.4],
      mist: [0.3, 0.2, 0, 0, 0, 0.1, 0.2],
    },
    // Closing in: flurries by the last chairs.
    {
      cover: [0.4, 0.5, 0.65, 0.8, 0.9, 0.95, 0.95],
      snowfall: [0, 0, 0, 0.1, 0.25, 0.4, 0.45],
      wind: [0.3, 0.4, 0.5, 0.6, 0.7, 0.7, 0.65],
      mist: [0.1, 0, 0, 0, 0.1, 0.2, 0.3],
    },
    // Lifting: grey first chairs, a bright afternoon.
    {
      cover: [0.95, 0.9, 0.8, 0.65, 0.5, 0.4, 0.35],
      snowfall: [0.3, 0.2, 0.1, 0, 0, 0, 0],
      wind: [0.6, 0.55, 0.5, 0.4, 0.35, 0.3, 0.25],
      mist: [0.5, 0.4, 0.2, 0.1, 0, 0, 0],
    },
  ],
  snow: [
    // It snows all day, harder around noon.
    {
      cover: [0.95, 1, 1, 1, 1, 1, 0.95],
      snowfall: [0.55, 0.75, 1, 0.9, 0.7, 0.8, 0.6],
      wind: [0.35, 0.45, 0.6, 0.6, 0.5, 0.5, 0.4],
      mist: [0.3, 0.3, 0.4, 0.4, 0.3, 0.3, 0.3],
    },
    // A squall that passes: the light comes back for the last chairs.
    {
      cover: [0.85, 0.95, 1, 1, 0.9, 0.7, 0.55],
      snowfall: [0.4, 0.7, 1, 0.95, 0.5, 0.3, 0.15],
      wind: [0.5, 0.7, 0.9, 0.85, 0.6, 0.45, 0.35],
      mist: [0.2, 0.3, 0.5, 0.5, 0.3, 0.1, 0],
    },
    // Builds from a few flakes to a whiteout.
    {
      cover: [0.7, 0.8, 0.9, 1, 1, 1, 1],
      snowfall: [0.15, 0.3, 0.45, 0.65, 0.85, 1, 1],
      wind: [0.25, 0.3, 0.4, 0.5, 0.65, 0.8, 0.85],
      mist: [0.1, 0.1, 0.2, 0.3, 0.4, 0.5, 0.5],
    },
  ],
  powder: [
    // Cold and still: the snow stays where it fell.
    {
      cover: [0, 0, 0, 0, 0.05, 0.05, 0.1],
      snowfall: NONE,
      wind: [0.05, 0.1, 0.1, 0.15, 0.2, 0.2, 0.15],
      mist: [0.6, 0.35, 0.1, 0, 0, 0, 0],
    },
    // The wind gets up after noon and smokes the ridges.
    {
      cover: [0, 0, 0.05, 0.1, 0.2, 0.25, 0.3],
      snowfall: NONE,
      wind: [0.15, 0.25, 0.4, 0.6, 0.8, 0.85, 0.75],
      mist: [0.4, 0.2, 0, 0, 0, 0, 0],
    },
  ],
};

// The tables above carry one key per chair of the day (KEYS): a change of
// CHAIRS_PER_DAY must fail here, loudly, rather than have sample() read
// past a track and turn the sky to NaN.
for (const [weather, arcs] of Object.entries(ARCS)) {
  for (const arc of arcs) {
    for (const track of [arc.cover, arc.snowfall, arc.wind, arc.mist]) {
      if (track.length !== KEYS) {
        throw new Error(
          `WeatherDay: ${weather} arc carries ${track.length} keys, expected ${KEYS}`,
        );
      }
    }
  }
}

/** New snow on the groom per chair of full snowfall. */
const FRESH_PER_CHAIR = 0.45;
/** Loose snow off-piste when the day starts, and what a chair of riders
 *  tracks out of a powder morning. */
const POWDER_AT_DAWN: Record<Weather, number> = { clear: 0.15, cloudy: 0.2, snow: 0.4, powder: 1 };
const TRACKED_OUT_PER_CHAIR = 0.04;
/** How far a key may sit from its arc (the same arc never repeats exactly). */
const JITTER = 0.07;

interface DayTracks extends Arc {
  fresh: Track;
  powder: Track;
}

const cache = new Map<string, DayTracks>();

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

function tracksFor(seed: number, day: number): DayTracks {
  const key = `${seed}:${day}`;
  const known = cache.get(key);
  if (known) return known;
  const weather = weatherFor(seed, day);
  const arcs = ARCS[weather];
  const rng = dayRng(seed, day, 'sky');
  // The first day is met in its best light: the plain bluebird.
  const arc = day <= 1 ? arcs[0]! : arcs[rng.int(0, arcs.length - 1)]!;
  // A still or dry key stays exactly so: jitter never invents snow or wind.
  const jitter = (track: Track): number[] =>
    track.map((v) => (v === 0 ? 0 : clamp01(v + rng.range(-JITTER, JITTER))));
  const snowfall = jitter(arc.snowfall);
  const fresh: number[] = [];
  const powder: number[] = [];
  let lying = 0;
  for (let k = 0; k < KEYS; k++) {
    if (k > 0) lying += ((snowfall[k - 1]! + snowfall[k]!) / 2) * FRESH_PER_CHAIR;
    fresh.push(clamp01(lying));
    powder.push(clamp01(POWDER_AT_DAWN[weather] - TRACKED_OUT_PER_CHAIR * k + lying));
  }
  const tracks: DayTracks = {
    cover: jitter(arc.cover),
    snowfall,
    wind: jitter(arc.wind),
    mist: jitter(arc.mist),
    fresh,
    powder,
  };
  if (cache.size > 16) cache.clear();
  cache.set(key, tracks);
  return tracks;
}

function sample(track: Track, at: number): number {
  const i = Math.min(KEYS - 2, Math.floor(at));
  const t = at - i;
  return track[i]! + (track[i + 1]! - track[i]!) * t;
}

/**
 * The weather at a point of the day (`dayFraction` 0 = first chair of the
 * morning, 1 = golden hour — the VacationClock's fraction).
 */
export function weatherMoment(seed: number, day: number, dayFraction: number): WeatherMoment {
  const tracks = tracksFor(seed, day);
  const at = clamp01(dayFraction) * (KEYS - 1);
  return {
    cover: sample(tracks.cover, at),
    snowfall: sample(tracks.snowfall, at),
    wind: sample(tracks.wind, at),
    mist: sample(tracks.mist, at),
    fresh: sample(tracks.fresh, at),
    powder: sample(tracks.powder, at),
  };
}

/** The sky in a few words ("nevando forte", "sol entre nuvens com vento"). */
export function momentLabel(moment: WeatherMoment): string {
  const sky =
    moment.snowfall >= 0.6
      ? 'nevando forte'
      : moment.snowfall >= 0.22
        ? 'nevando'
        : moment.cover >= 0.65
          ? 'nublado'
          : moment.cover >= 0.28
            ? 'sol entre nuvens'
            : moment.mist >= 0.45
              ? 'neblina no vale'
              : 'céu limpo';
  return moment.wind >= 0.65 ? `${sky} com vento` : sky;
}

/** Where the morning and the afternoon are read for the forecast. */
const MORNING_AT = 1 / (KEYS - 1);
const AFTERNOON_AT = (KEYS - 2) / (KEYS - 1);

/**
 * How the day goes, for the forecast: null when it holds one sky from end to
 * end (the day's own label says it all), otherwise "manhã: …, tarde: …".
 */
export function dayArcLabel(seed: number, day: number): string | null {
  const morning = momentLabel(weatherMoment(seed, day, MORNING_AT));
  const afternoon = momentLabel(weatherMoment(seed, day, AFTERNOON_AT));
  return morning === afternoon ? null : `manhã: ${morning}, tarde: ${afternoon}`;
}

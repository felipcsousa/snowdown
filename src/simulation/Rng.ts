/**
 * Deterministic PRNG (mulberry32). Gameplay randomness must come from here so
 * a run can be reproduced from (seed, input stream) — never Math.random().
 */
export class Rng {
  private state: number;

  constructor(seed: number) {
    this.state = seed >>> 0;
  }

  /** Uniform float in [0, 1). */
  next(): number {
    this.state = (this.state + 0x6d2b79f5) | 0;
    let t = this.state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  /** Uniform float in [min, max). */
  range(min: number, max: number): number {
    return min + this.next() * (max - min);
  }

  /** Uniform integer in [min, max] inclusive. */
  int(min: number, max: number): number {
    return Math.floor(this.range(min, max + 1));
  }
}

/**
 * The one home for day-derived randomness: a stream per consumer, each mixing
 * the vacation's seed with the day number so a given day always draws the
 * same rolls (reloading never rerolls the weather or the event of the day).
 */
export type DayRngStream = 'weather' | 'events' | 'sky';

/** Per-stream mix constants: each stream reproduces its original recipe. */
const DAY_STREAM: Record<DayRngStream, { mul: number; xor: number }> = {
  weather: { mul: 0x9e3779b1, xor: 0 },
  events: { mul: 0x85ebca6b, xor: 0x51ed27 },
  sky: { mul: 0xc2b2ae35, xor: 0x27d4eb },
};

/** The draw of `stream` for `day` of a vacation (same inputs, same rolls). */
export function dayRng(seed: number, day: number, stream: DayRngStream): Rng {
  const { mul, xor } = DAY_STREAM[stream];
  return new Rng((seed ^ Math.imul(day, mul) ^ xor) >>> 0);
}

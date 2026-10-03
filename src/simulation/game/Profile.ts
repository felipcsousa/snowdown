/**
 * The rider's saved vacation: records, notebook stamps, snowflakes ever
 * collected and the jacket being worn. Plain JSON data, versioned; the app
 * injects the storage so the game layer stays free of DOM and tests can pin
 * a profile. Nothing here is authoritative for the simulation.
 */

import { createClockState, normalizeClockState, type ClockState } from './VacationClock';

export const PROFILE_VERSION = 1;
export const DEFAULT_JACKET_ID = 'laranja';

export interface Profile {
  version: typeof PROFILE_VERSION;
  /** Best time (s) per piste id. */
  records: Record<string, number>;
  /** Earned stamp ids (`<pisteId>:<kind>`), in the order they were earned. */
  stamps: string[];
  /** Ids of every snowflake collected at least once. */
  flakes: number[];
  /** Ids of the lessons completed (see Lesson.ts). */
  lessons: string[];
  /** The vacation day (see VacationClock.ts). */
  clock: ClockState;
  /** Seed of this vacation's weather and events (drawn once, at creation). */
  seed: number;
  /** Events of the day won so far, and the day the last one was won on. */
  eventsWon: number;
  eventDay: number;
  /**
   * Powder progress: seconds really ridden off-piste, and the day they count
   * for (-1 = none). Kept at save checkpoints (chair spends, event wins), so
   * a reload resumes the day's powder event instead of losing it.
   */
  powderDay: number;
  powderSec: number;
  /** The guide cleared the rider for heliski. */
  heliski: boolean;
  /** Equipped jacket id (see Notebook's JACKETS). */
  jacket: string;
}

export interface ProfileStore {
  load(): Profile;
  save(profile: Profile): void;
}

/** `seed` picks the vacation's weather and events; the app draws one per
 *  new save (tests keep the default for a known calendar). */
export function createProfile(seed = 1): Profile {
  return {
    version: PROFILE_VERSION,
    records: {},
    stamps: [],
    flakes: [],
    lessons: [],
    clock: createClockState(),
    seed: seed >>> 0,
    eventsWon: 0,
    eventDay: 0,
    powderDay: -1,
    powderSec: 0,
    heliski: false,
    jacket: DEFAULT_JACKET_ID,
  };
}

/**
 * Any stored value → a valid profile. Unknown or damaged fields fall back to
 * their defaults one by one: a corrupt entry never costs the whole save.
 */
export function normalizeProfile(raw: unknown, newSeed = 1): Profile {
  const p = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const natural = (value: unknown): number | null =>
    typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : null;
  const profile = createProfile(natural(p.seed) ?? newSeed);
  profile.eventsWon = natural(p.eventsWon) ?? 0;
  profile.eventDay = natural(p.eventDay) ?? 0;
  // Powder seconds accumulate per frame, so unlike the day they need no
  // integer; the day itself is a whole one (or the -1 "none" sentinel).
  profile.powderDay =
    typeof p.powderDay === 'number' && Number.isInteger(p.powderDay) && p.powderDay >= -1
      ? p.powderDay
      : -1;
  profile.powderSec =
    typeof p.powderSec === 'number' && Number.isFinite(p.powderSec) && p.powderSec >= 0
      ? p.powderSec
      : 0;
  profile.heliski = p.heliski === true;
  if (p.records && typeof p.records === 'object') {
    for (const [id, value] of Object.entries(p.records as Record<string, unknown>)) {
      if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
        profile.records[id] = value;
      }
    }
  }
  if (Array.isArray(p.stamps)) {
    profile.stamps = [...new Set(p.stamps.filter((s): s is string => typeof s === 'string'))];
  }
  if (Array.isArray(p.flakes)) {
    profile.flakes = [
      ...new Set(p.flakes.filter((n): n is number => typeof n === 'number' && Number.isInteger(n))),
    ];
  }
  if (Array.isArray(p.lessons)) {
    profile.lessons = [...new Set(p.lessons.filter((s): s is string => typeof s === 'string'))];
  }
  profile.clock = normalizeClockState(p.clock);
  if (typeof p.jacket === 'string' && p.jacket.length > 0) profile.jacket = p.jacket;
  return profile;
}

/**
 * Folds the pre-profile records (one storage key per piste) into a profile:
 * the faster time wins, so a migration can run more than once harmlessly.
 */
export function mergeLegacyRecords(
  profile: Profile,
  legacy: Readonly<Record<string, number | null>>,
): boolean {
  let changed = false;
  for (const [id, time] of Object.entries(legacy)) {
    if (time === null || !Number.isFinite(time) || time <= 0) continue;
    const current = profile.records[id];
    if (current === undefined || time < current) {
      profile.records[id] = time;
      changed = true;
    }
  }
  return changed;
}

/** In-memory store (tests, storage-less browsers). */
export function memoryProfileStore(initial: Profile = createProfile()): ProfileStore {
  let saved = normalizeProfile(initial);
  return {
    load: () => normalizeProfile(saved),
    save: (profile) => {
      saved = normalizeProfile(profile);
    },
  };
}

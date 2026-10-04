import { describe, expect, it } from 'vitest';
import {
  eventFor,
  eventOpen,
  eventWindowLabel,
  runWinsEvent,
  type DayEvent,
  type PowderDayEvent,
  type RecordRunContext,
} from './DayEvent';
import type { PisteInfo } from './GameSession';
import type { RunFacts } from './runFacts';
import { isCleanLine } from './runFacts';
import { CHAIRS_PER_DAY } from './VacationClock';
import { weatherFor, type Weather } from './Weather';

const PISTES: PisteInfo[] = [
  { id: 'lake-route', name: 'Lake Route', startRegionId: 'start-lake', medals: [60, 70, 90] },
  {
    id: 'village-descent',
    name: 'Village Descent',
    startRegionId: 'start-village',
    medals: [50, 60, 80],
    styleTarget: 3000,
  },
];

function run(over: Partial<RunFacts & RecordRunContext> = {}): RunFacts & RecordRunContext {
  return {
    pisteId: 'lake-route',
    timeSec: 80,
    falls: 0,
    skidSec: 10,
    trickScore: 0,
    previousBestSec: null,
    medal: false,
    ...over,
  };
}

/** A bare event of `kind`, narrowed to it (the window and copy are stubs). */
function event<K extends DayEvent['kind']>(
  kind: K,
  over: Partial<Extract<DayEvent, { kind: K }>> = {},
): Extract<DayEvent, { kind: K }> {
  return {
    pisteId: 'lake-route',
    title: '',
    goal: '',
    fromChair: 1,
    untilChair: 4,
    target: 0,
    ...over,
    kind,
  } as Extract<DayEvent, { kind: K }>;
}

describe('weatherFor', () => {
  it('is fixed by seed and day, and the first day is clear', () => {
    for (const seed of [1, 77, 123456]) {
      expect(weatherFor(seed, 1)).toBe('clear');
      for (let day = 1; day <= 30; day++) {
        expect(weatherFor(seed, day)).toBe(weatherFor(seed, day));
      }
    }
  });

  it('powder days are exactly the clear days after snow, and every kind shows up', () => {
    const seen = new Set<Weather>();
    for (let seed = 1; seed <= 20; seed++) {
      for (let day = 2; day <= 40; day++) {
        const today = weatherFor(seed, day);
        seen.add(today);
        if (today === 'powder') expect(weatherFor(seed, day - 1)).toBe('snow');
        if (weatherFor(seed, day - 1) === 'snow') expect(today).not.toBe('clear');
      }
    }
    expect([...seen].sort()).toEqual(['clear', 'cloudy', 'powder', 'snow']);
  });
});

describe('eventFor', () => {
  it('is the same on a reload and follows the weather', () => {
    for (let day = 1; day <= 40; day++) {
      const weather = weatherFor(9, day);
      const first = eventFor(9, day, weather, PISTES)!;
      expect(eventFor(9, day, weather, PISTES)).toEqual(first);
      const kind = { clear: 'record', cloudy: 'park', snow: 'clean', powder: 'powder' };
      expect(first.kind).toBe(kind[weather]);
      expect(first.fromChair).toBeGreaterThanOrEqual(0);
      expect(first.untilChair).toBeGreaterThan(first.fromChair + 2);
      expect(first.untilChair).toBeLessThanOrEqual(CHAIRS_PER_DAY);
      expect(first.kind === 'powder' ? first.pisteId === null : first.pisteId !== null).toBe(true);
    }
  });

  it('has nothing to hold on a world without pistes', () => {
    expect(eventFor(1, 1, 'clear', [])).toBeNull();
  });

  it('a park session asks for more than the piste’s style stamp', () => {
    for (let day = 1; day <= 40; day++) {
      const e = eventFor(3, day, 'cloudy', PISTES)!;
      expect(e.kind).toBe('park');
      expect(e.target).toBe(e.pisteId === 'village-descent' ? 4500 : 1500);
    }
  });

  it('a park goal reads its points as pt-BR prose ("1.500")', () => {
    for (let day = 1; day <= 40; day++) {
      const e = eventFor(3, day, 'cloudy', PISTES)!;
      expect(e.goal).toBe(
        e.pisteId === 'village-descent'
          ? 'Some 4.500 pts em manobras numa só descida.'
          : 'Some 1.500 pts em manobras numa só descida.',
      );
    }
  });
});

describe('event window', () => {
  it('opens and closes by chairs used', () => {
    const e = event('clean');
    expect([0, 1, 3, 4].map((chairs) => eventOpen(e, chairs))).toEqual([false, true, true, false]);
    expect(eventWindowLabel(e, 0)).toBe('abre no meio da manhã');
    expect(eventWindowLabel(e, 2)).toBe('aberto até o começo da tarde');
    expect(eventWindowLabel(e, 4)).toBe('encerrado por hoje');
  });
});

describe('runWinsEvent', () => {
  it('only a run on the event’s piste counts', () => {
    expect(runWinsEvent(event('clean'), run({ pisteId: 'village-descent' }))).toBe(false);
    expect(runWinsEvent(event('clean'), run())).toBe(true);
  });

  it('clean line: no falls, little skidding', () => {
    expect(runWinsEvent(event('clean'), run({ falls: 1 }))).toBe(false);
    expect(runWinsEvent(event('clean'), run({ skidSec: 30 }))).toBe(false);
  });

  it('clean line: an untimed run wins nothing here (the notebook stamp would pass it)', () => {
    expect(runWinsEvent(event('clean'), run({ timeSec: 0 }))).toBe(false);
    expect(isCleanLine(run({ timeSec: 0 }))).toBe(true);
  });

  it('record: beat the previous best, or medal on a first time', () => {
    const record = event('record');
    expect(runWinsEvent(record, run({ previousBestSec: 85 }))).toBe(true);
    expect(runWinsEvent(record, run({ previousBestSec: 80 }))).toBe(false);
    expect(runWinsEvent(record, run({ medal: false }))).toBe(false);
    expect(runWinsEvent(record, run({ medal: true }))).toBe(true);
  });

  it('park: the trick points of one run; powder is not a run event at all', () => {
    const park = event('park', { target: 1500 });
    expect(runWinsEvent(park, run({ trickScore: 1499 }))).toBe(false);
    expect(runWinsEvent(park, run({ trickScore: 1500 }))).toBe(true);
    const powder: PowderDayEvent = event('powder', { pisteId: null, target: 45 });
    // @ts-expect-error — a powder event is won by riding, never by a run.
    expect(runWinsEvent(powder, run())).toBe(false);
  });
});

/**
 * The vacation day, moved by chair rides — never by minutes. Pausing,
 * stopping to look at the view or speeding a lift up cost nothing; going up
 * the mountain is what moves the day on. The count is the engine, not
 * something the player keeps: on screen the day is its light and its sky
 * ("Dia 3 · fim de tarde"). The day never ends by itself: after the last
 * chair the light stays at golden hour until the rider sleeps at the lodge.
 * Pure; the profile carries the state.
 */

/** Chair rides in a day. The last one is "the last chair". */
export const CHAIRS_PER_DAY = 7;

export interface ClockState {
  /** Vacation day, from 1. */
  day: number;
  /** Chairs used today (0..CHAIRS_PER_DAY; rides past the last are free). */
  chairs: number;
  /** What today amounted to (the lodge's summary). */
  runs: number;
  stamps: number;
  lessons: number;
}

export type DayPhase = 'manhã' | 'dia' | 'fim de tarde';

/** What using a chair meant for the day. */
export type ChairUse = 'counted' | 'last-call' | 'day-over' | 'overtime';

export function createClockState(): ClockState {
  return { day: 1, chairs: 0, runs: 0, stamps: 0, lessons: 0 };
}

export function normalizeClockState(raw: unknown): ClockState {
  const c = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const count = (key: keyof ClockState, min: number, max = Number.MAX_SAFE_INTEGER): number => {
    const value = c[key];
    return typeof value === 'number' && Number.isInteger(value)
      ? Math.max(min, Math.min(max, value))
      : min;
  };
  return {
    day: count('day', 1),
    chairs: count('chairs', 0, CHAIRS_PER_DAY),
    runs: count('runs', 0),
    stamps: count('stamps', 0),
    lessons: count('lessons', 0),
  };
}

/** Day fraction (0 = first light, 1 = golden hour) after `chairs` rides. */
export function dayFraction(chairs: number): number {
  return Math.max(0, Math.min(1, chairs / (CHAIRS_PER_DAY - 1)));
}

export function dayPhase(chairs: number): DayPhase {
  const f = dayFraction(chairs);
  return f < 0.3 ? 'manhã' : f < 0.7 ? 'dia' : 'fim de tarde';
}

export class VacationClock {
  constructor(
    private readonly state: ClockState,
    private readonly save: () => void = () => {},
  ) {}

  get day(): number {
    return this.state.day;
  }

  get chairs(): number {
    return this.state.chairs;
  }

  get fraction(): number {
    return dayFraction(this.state.chairs);
  }

  /** Where the day will be after one more chair (the light a ride heads to). */
  get fractionAfterChair(): number {
    return dayFraction(Math.min(CHAIRS_PER_DAY, this.state.chairs + 1));
  }

  get phase(): DayPhase {
    return dayPhase(this.state.chairs);
  }

  get over(): boolean {
    return this.state.chairs >= CHAIRS_PER_DAY;
  }

  get summary(): Readonly<ClockState> {
    return this.state;
  }

  /** "Dia 3 · fim de tarde". */
  get label(): string {
    return `Dia ${this.state.day} · ${this.phase}`;
  }

  /** A chair ride was taken: the day moves on. */
  useChair(): ChairUse {
    if (this.over) return 'overtime';
    this.state.chairs += 1;
    this.save();
    if (this.over) return 'day-over';
    return this.state.chairs === CHAIRS_PER_DAY - 1 ? 'last-call' : 'counted';
  }

  note(what: 'runs' | 'stamps' | 'lessons', count = 1): void {
    if (count <= 0) return;
    this.state[what] += count;
    this.save();
  }

  /** A night at the lodge: the next day starts fresh, whatever hour it was. */
  sleep(): void {
    this.state.day += 1;
    this.state.chairs = 0;
    this.state.runs = 0;
    this.state.stamps = 0;
    this.state.lessons = 0;
    this.save();
  }
}

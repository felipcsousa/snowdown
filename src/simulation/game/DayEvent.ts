import { Rng } from '../Rng';
import type { PisteInfo } from './GameSession';
import { CLEAN_SKID_MAX, DEFAULT_STYLE_TARGET, type RunFacts } from './Notebook';
import { CHAIRS_PER_DAY } from './VacationClock';
import type { Weather } from './Weather';

/**
 * The event of the day: one opportunity, picked from the day's weather and
 * the profile's seed (reloading never rerolls it), open for a stretch of the
 * day counted in chairs. Taking it is optional and a missed kind comes back
 * on a later day. Pure: fed finished runs and off-piste riding.
 */
export type DayEventKind = 'record' | 'park' | 'clean' | 'powder';

export interface DayEvent {
  kind: DayEventKind;
  /** Piste the event is held on (null: anywhere off-piste). */
  pisteId: string | null;
  title: string;
  /** What to do, in one line. */
  goal: string;
  /** Open while the chairs used today are in [fromChair, untilChair). */
  fromChair: number;
  untilChair: number;
  /** park: trick points in one run; powder: seconds off-piste. */
  target: number;
}

/** Off-piste riding counts above this speed (m/s): standing in the trees is not it. */
export const POWDER_MIN_SPEED_MS = 5;
const POWDER_TARGET_SEC = 45;
/** A park session asks for this much more than the piste's style stamp. */
const PARK_FACTOR = 1.5;

/** The event is the weather's headline activity (see WEATHER_INFO). */
const KIND_BY_WEATHER: Record<Weather, DayEventKind> = {
  clear: 'record',
  cloudy: 'park',
  snow: 'clean',
  powder: 'powder',
};

export function eventFor(
  seed: number,
  day: number,
  weather: Weather,
  pistes: readonly PisteInfo[],
): DayEvent | null {
  if (pistes.length === 0) return null;
  const rng = new Rng((seed ^ Math.imul(day, 0x85ebca6b) ^ 0x51ed27) >>> 0);
  const kind = KIND_BY_WEATHER[weather];
  const piste = pistes[rng.int(0, pistes.length - 1)]!;
  // Opens within the first chairs and stays open for three or four of them.
  const fromChair = rng.int(0, 2);
  const untilChair = Math.min(CHAIRS_PER_DAY, fromChair + rng.int(3, 4));
  const window = { fromChair, untilChair };
  switch (kind) {
    case 'record':
      return {
        kind,
        pisteId: piste.id,
        title: `Dia de recorde · ${piste.name}`,
        goal: 'Bata seu melhor tempo na pista (ou ganhe uma medalha, se ainda não tem tempo).',
        target: 0,
        ...window,
      };
    case 'park': {
      const target =
        Math.round(((piste.styleTarget ?? DEFAULT_STYLE_TARGET) * PARK_FACTOR) / 100) * 100;
      return {
        kind,
        pisteId: piste.id,
        title: `Sessão de manobras · ${piste.name}`,
        goal: `Some ${target.toLocaleString('en-US')} pts em manobras numa só descida.`,
        target,
        ...window,
      };
    }
    case 'clean':
      return {
        kind,
        pisteId: piste.id,
        title: `Linha limpa · ${piste.name}`,
        goal: `Desça sem cair e com até ${Math.round(CLEAN_SKID_MAX * 100)}% do tempo derrapando.`,
        target: 0,
        ...window,
      };
    case 'powder':
      return {
        kind,
        pisteId: null,
        title: 'Neve fresca fora de pista',
        goal: `Ande ${POWDER_TARGET_SEC} s fora das pistas, em velocidade.`,
        target: POWDER_TARGET_SEC,
        ...window,
      };
  }
}

export function eventOpen(event: DayEvent, chairs: number): boolean {
  return chairs >= event.fromChair && chairs < event.untilChair;
}

/** "aberto até a cadeira 5" / "abre na cadeira 2" / "encerrado". */
export function eventWindowLabel(event: DayEvent, chairs: number): string {
  if (chairs < event.fromChair) return `abre na cadeira ${event.fromChair}`;
  if (chairs >= event.untilChair) return 'encerrado por hoje';
  return `aberto até a cadeira ${event.untilChair}`;
}

/** What a finished run needs to say for the event (the facts plus records). */
export interface EventRunFacts extends RunFacts {
  /** Best time on the piste BEFORE this run (null = none). */
  previousBestSec: number | null;
  /** The run earned a medal. */
  medal: boolean;
}

/** Did this run win the event? (Run events only; powder is fed by time.) */
export function runWinsEvent(event: DayEvent, run: EventRunFacts): boolean {
  if (event.pisteId !== run.pisteId) return false;
  switch (event.kind) {
    case 'record':
      return run.previousBestSec === null ? run.medal : run.timeSec < run.previousBestSec;
    case 'park':
      return run.trickScore >= event.target;
    case 'clean':
      return run.falls === 0 && run.timeSec > 0 && run.skidSec / run.timeSec <= CLEAN_SKID_MAX;
    case 'powder':
      return false;
  }
}

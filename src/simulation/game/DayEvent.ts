import { dayRng } from '../Rng';
import { formatPts } from '../format';
import {
  CLEAN_SKID_MAX,
  isCleanLine,
  styleTargetFor,
  type PisteInfo,
  type RunFacts,
} from './runFacts';
import { CHAIRS_PER_DAY } from './VacationClock';
import type { Weather } from './Weather';

/**
 * The event of the day: one opportunity, picked from the day's weather and
 * the profile's seed (reloading never rerolls it), open for a stretch of the
 * day counted in chairs. Taking it is optional and a missed kind comes back
 * on a later day. Pure: fed finished runs and off-piste riding.
 */
export type DayEventKind = 'record' | 'park' | 'clean' | 'powder';

/** The copy and window every event carries, whatever its kind. */
interface DayEventBase {
  /** Piste the event is held on (null: anywhere off-piste). */
  pisteId: string | null;
  title: string;
  /** What to do, in one line. */
  goal: string;
  /** Open while the chairs used today are in [fromChair, untilChair). */
  fromChair: number;
  untilChair: number;
}

/** Won — or missed — by one finished run on its piste. */
export interface RecordDayEvent extends DayEventBase {
  kind: 'record';
  pisteId: string;
  target: 0;
}

/** Trick points in one run. */
export interface ParkDayEvent extends DayEventBase {
  kind: 'park';
  pisteId: string;
  target: number;
}

/** No falls and little skidding. */
export interface CleanDayEvent extends DayEventBase {
  kind: 'clean';
  pisteId: string;
  target: 0;
}

/** A run event: judged by `runWinsEvent` (powder is fed by time instead). */
export type RunDayEvent = RecordDayEvent | ParkDayEvent | CleanDayEvent;

/** Won by seconds really ridden off-piste today (VacationDay counts them). */
export interface PowderDayEvent extends DayEventBase {
  kind: 'powder';
  pisteId: null;
  /** Seconds off-piste needed. */
  target: number;
}

export type DayEvent = RunDayEvent | PowderDayEvent;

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
  const rng = dayRng(seed, day, 'events');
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
      const target = Math.round((styleTargetFor(piste) * PARK_FACTOR) / 100) * 100;
      return {
        kind,
        pisteId: piste.id,
        title: `Sessão de manobras · ${piste.name}`,
        goal: `Some ${formatPts(target)} pts em manobras numa só descida.`,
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

/** The point of the day each chair count stands for, as the player reads
 *  it: the window is told in hours of light, never in chairs. */
const DAY_MOMENTS = [
  'o começo da manhã',
  'o meio da manhã',
  'o fim da manhã',
  'o meio-dia',
  'o começo da tarde',
  'o meio da tarde',
  'o fim da tarde',
  'o pôr do sol',
] as const;

function dayMoment(chairs: number): string {
  return DAY_MOMENTS[Math.max(0, Math.min(DAY_MOMENTS.length - 1, chairs))]!;
}

/** "aberto até o meio da tarde" / "abre no fim da manhã" / "encerrado". */
export function eventWindowLabel(event: DayEvent, chairs: number): string {
  if (chairs < event.fromChair) return `abre n${dayMoment(event.fromChair)}`;
  if (chairs >= event.untilChair) return 'encerrado por hoje';
  return `aberto até ${dayMoment(event.untilChair)}`;
}

/** The record context: read by the 'record' kind of event alone. */
export interface RecordRunContext {
  /** Best time on the piste BEFORE this run (null = none). */
  previousBestSec: number | null;
  /** The run earned a medal. */
  medal: boolean;
}

/**
 * What a finished run needs to say for the event: the run itself always, and
 * the record context only where the event is a 'record'. Feeding the context
 * for the other kinds is harmless — the type simply doesn't ask for it.
 */
export type EventRunFacts<E extends RunDayEvent = RunDayEvent> = RunFacts &
  (E extends RecordDayEvent ? RecordRunContext : object);

/** Did this run win the event? (Run events only; powder is fed by time.) */
export function runWinsEvent<E extends RunDayEvent>(event: E, run: EventRunFacts<E>): boolean {
  if (event.pisteId !== run.pisteId) return false;
  if (event.kind === 'record') {
    // The context rides on `run` (EventRunFacts<E> narrows with the event's
    // kind, which the compiler sees on `event`, not on the generic `run`).
    const facts = run as RunFacts & RecordRunContext;
    return facts.previousBestSec === null ? facts.medal : run.timeSec < facts.previousBestSec;
  }
  if (event.kind === 'park') return run.trickScore >= event.target;
  // The event refuses an untimed run outright (requireTimed — see
  // isCleanLine): the notebook's stamp judges the same rule without it.
  return isCleanLine(run, { requireTimed: true });
}

import type { ToastTone } from './GameSession';
import {
  POWDER_MIN_SPEED_MS,
  eventFor,
  eventOpen,
  eventWindowLabel,
  runWinsEvent,
  type DayEvent,
} from './DayEvent';
import type { Jacket } from './Wardrobe';
import type { PisteInfo, RunFacts } from './runFacts';
import type { RecordRunContext } from './DayEvent';
import { CHAIRS_PER_DAY, type ChairUse, type DayPhase } from './VacationClock';
import { WEATHER_INFO, weatherFor } from './Weather';

/**
 * The vacation day as a rule set: which event today holds, when it is open,
 * what wins it (a finished run, or seconds really ridden off-piste), and the
 * news each of those moments makes. Pure — no DOM, no clock of its own: the
 * controller feeds it the day, the chairs used and the ride's facts each
 * frame, and wires the plain news it returns to the session's toast queue.
 * The event is drawn once per day (seed + day), so reloading never rerolls
 * it; the powder ridden so far today comes from the profile, so a reload
 * resumes it, and a new day starts it over.
 */

/** A plain piece of game news: exactly what GameSession.toast takes. */
export interface DayNews {
  title: string;
  body: string;
  tone: ToastTone;
}

/** The ride facts the powder event is fed per frame (the tracker's view). */
export interface PowderRide {
  /** Really riding: on the board, grounded, not walking. */
  riding: boolean;
  /** Off the pistes right now. */
  offPiste: boolean;
  /** Horizontal speed (m/s). */
  speedMs: number;
}

export interface VacationDayDeps {
  /** Seed of this vacation's weather and events (see Notebook). */
  seed: number;
  /** Pistes an event may be held on (empty on fixture worlds: no events). */
  pistes: readonly PisteInfo[];
  /** True once the event of `day` was won (the profile remembers). */
  eventWonOn(day: number): boolean;
  /** Records the day's event as won; returns the jackets it unlocked. */
  winEvent(day: number): readonly Jacket[];
  /**
   * Powder seconds already saved for `day` (the profile keeps them at the
   * save checkpoints), so a reload resumes the event; 0 for another day.
   */
  powderProgress(day: number): number;
}

export class VacationDay {
  private readonly deps: VacationDayDeps;
  /** The event drawn for `drawnDay` (cached: the seed fixes it). */
  private drawnDay = 0;
  private drawn: DayEvent | null = null;
  /** Seconds ridden off-piste today (the powder event's progress). */
  private powder = 0;

  constructor(deps: VacationDayDeps) {
    this.deps = deps;
  }

  /** Today's event, drawn once per day; a new day redraws it (and resets
   *  the powder count). Null on worlds without pistes. */
  event(day: number): DayEvent | null {
    if (this.drawnDay !== day) {
      this.drawnDay = day;
      // The powder already ridden today comes from the profile (a reload
      // resumes it); a genuinely new day reads no saved seconds and starts
      // from zero.
      this.powder = this.deps.powderProgress(day);
      this.drawn = eventFor(this.deps.seed, day, weatherFor(this.deps.seed, day), this.deps.pistes);
    }
    return this.drawn;
  }

  /** The event while it can still be won today: window open, not won yet. */
  openEvent(day: number, chairs: number): DayEvent | null {
    const event = this.event(day);
    return event && !this.deps.eventWonOn(day) && eventOpen(event, chairs) ? event : null;
  }

  /** Seconds ridden off-piste today so far (the notebook's progress line). */
  get powderSec(): number {
    return this.powder;
  }

  /** Per-frame powder progress: counts fast off-piste riding toward the
   *  event. Returns the win news the frame the target is reached. */
  notePowder(ride: PowderRide, dtSec: number, day: number, chairs: number): DayNews[] {
    const event = this.openEvent(day, chairs);
    if (event?.kind !== 'powder') return [];
    if (!ride.riding || !ride.offPiste || ride.speedMs < POWDER_MIN_SPEED_MS) return [];
    this.powder += dtSec;
    return this.powder >= event.target ? this.winNews(event, day) : [];
  }

  /** A finished run: does it win today's event? Returns the win news. */
  noteRunFinished(facts: RunFacts & RecordRunContext, day: number, chairs: number): DayNews[] {
    const event = this.openEvent(day, chairs);
    // Powder is won by riding, never by a run.
    if (!event || event.kind === 'powder') return [];
    return runWinsEvent(event, facts) ? this.winNews(event, day) : [];
  }

  /** Morning news: the event of the day first, then the day and its
   *  weather. Toasts stack newest on top, so this order lets the day lead. */
  morningNews(day: number, chairs: number): DayNews[] {
    const news: DayNews[] = [];
    const event = this.event(day);
    if (event) {
      news.push({
        title: 'Evento do dia',
        body: `${event.title} · ${eventWindowLabel(event, chairs)}`,
        tone: 'info',
      });
    }
    const info = WEATHER_INFO[weatherFor(this.deps.seed, day)];
    news.push({ title: `Dia ${day} · ${info.label}`, body: info.headline, tone: 'info' });
    return news;
  }

  /** The announcements a spent chair makes, by what it meant for the day. */
  chairNews(use: ChairUse, what: string, day: number, chairs: number, phase: DayPhase): DayNews[] {
    if (use === 'counted') {
      return [
        {
          title: `Cadeira ${chairs} de ${CHAIRS_PER_DAY}`,
          body: `${what} · dia ${day}, ${phase}`,
          tone: 'info',
        },
      ];
    }
    if (use === 'last-call') {
      return [
        {
          title: 'Última cadeira à vista',
          body: 'Falta uma subida para o fim do dia',
          tone: 'info',
        },
      ];
    }
    if (use === 'day-over') {
      return [
        { title: 'Fim do dia', body: 'Desça até a vila e durma no alojamento', tone: 'info' },
      ];
    }
    return []; // overtime: the day already ended, nothing new to say
  }

  /** The event is won: the announcement plus a line per jacket it unlocked. */
  private winNews(event: DayEvent, day: number): DayNews[] {
    const jackets = this.deps.winEvent(day);
    const news: DayNews[] = [{ title: 'Evento vencido!', body: event.title, tone: 'medal' }];
    for (const jacket of jackets) {
      news.push({ title: 'Jaqueta nova', body: `${jacket.name} · no caderno`, tone: 'medal' });
    }
    return news;
  }
}

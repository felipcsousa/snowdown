import type { StampStatus } from '../simulation/game/Notebook';
import type { Notebook } from '../simulation/game/Notebook';
import type { PisteInfo } from '../simulation/game/runFacts';
import { medalFor } from '../simulation/game/runFacts';
import { formatRunTime } from '../simulation/format';
import { WEATHER_INFO, type Weather } from '../simulation/game/Weather';
import { eventWindowLabel, type DayEvent } from '../simulation/game/DayEvent';
import { LESSONS } from '../simulation/game/Lesson';
import { JACKETS } from '../simulation/game/Wardrobe';
import { PLAYER_JACKET_COLOR } from '../render/objects/jacketRecolour';
import type { LegendBadge, TrailMapLegend } from './TrailMapOverlay';
import type { LodgeView } from './LodgeOverlay';
import { escapeHtml } from './escapeHtml';

/** Today: the clock, the weather and the event of the day (plain data). */
export interface TodayView {
  /** "Dia 3 · fim de tarde". */
  clock: string;
  /** "nevando · dia de linhas limpas", plus the sky right now when it is
   *  not the day's own ("· agora: sol entre nuvens"). */
  weather: string;
  event: { title: string; goal: string; status: string; progress: string } | null;
  eventsWon: number;
}

/** The day's block, shared by the notebook page and the lodge. */
export function todayMarkup(today: TodayView): string {
  const event = today.event;
  return `<div class="today">
    <p class="today-clock">${escapeHtml(today.clock)}</p>
    <p class="today-weather">${escapeHtml(today.weather)}</p>
    ${
      event
        ? `<p class="today-event"><strong>${escapeHtml(event.title)}</strong> · ${escapeHtml(event.status)}${event.progress ? ` · ${escapeHtml(event.progress)}` : ''}<br>${escapeHtml(event.goal)}</p>`
        : ''
    }
  </div>`;
}

/** The vacation notebook as the pause menu draws it (plain data). */
export interface NotebookView {
  title: string;
  /** "Aprendiz em 2" — null once the top title is reached. */
  nextTitle: string | null;
  stampCount: number;
  stampTotal: number;
  pistes: Array<{ name: string; badge: string; stamps: StampStatus[] }>;
  today: TodayView;
  lessons: Array<{ name: string; detail: string; done: boolean }>;
  jackets: Array<{
    id: string;
    name: string;
    how: string;
    css: string;
    unlocked: boolean;
    equipped: boolean;
  }>;
}

/** One stamp as a small mark: filled once earned, coloured by its track. */
export function stampMark(stamp: StampStatus): string {
  const state = stamp.earned ? 'conquistado' : stamp.hint;
  return `<span class="stamp stamp-${stamp.track} ${stamp.earned ? 'is-earned' : ''}" role="img" aria-label="${escapeHtml(`${stamp.label}: ${state}`)}" title="${escapeHtml(`${stamp.label} · ${state}`)}"></span>`;
}

/** The four stamps of a piste in a row (trail map, result card). */
export function stampRow(stamps: readonly StampStatus[]): string {
  return `<span class="stamp-row">${stamps.map(stampMark).join('')}</span>`;
}

export function notebookMarkup(view: NotebookView): string {
  const pistes = view.pistes
    .map(
      (piste) => `<li class="nb-piste">
        <span class="ghud-badge badge-${piste.badge}"></span>
        <span class="nb-piste-name">${escapeHtml(piste.name)}</span>
        ${stampRow(piste.stamps)}
        <span class="nb-piste-next">${escapeHtml(nextGoal(piste.stamps))}</span>
      </li>`,
    )
    .join('');
  const jackets = view.jackets
    .map(
      (
        jacket,
      ) => `<button type="button" class="nb-jacket ${jacket.equipped ? 'is-equipped' : ''}" data-jacket="${escapeHtml(jacket.id)}" aria-pressed="${jacket.equipped}" ${jacket.unlocked ? '' : 'disabled'}>
        <span class="nb-swatch" style="background:${jacket.css}"></span>
        <span class="nb-jacket-name">${escapeHtml(jacket.name)}</span>
        <span class="nb-jacket-how">${jacket.equipped ? 'Vestindo' : jacket.unlocked ? 'Vestir' : escapeHtml(jacket.how)}</span>
      </button>`,
    )
    .join('');
  return `<div class="notebook">
    ${todayMarkup(view.today)}
    <p class="nb-title"><strong>${escapeHtml(view.title)}</strong> · ${view.stampCount}/${view.stampTotal} carimbos${view.nextTitle ? ` · ${escapeHtml(view.nextTitle)}` : ''} · ${view.today.eventsWon} ${view.today.eventsWon === 1 ? 'evento vencido' : 'eventos vencidos'}</p>
    <ul class="nb-pistes">${pistes}</ul>
    <p class="nb-legend"><span class="stamp stamp-control is-earned"></span> Controle <span class="stamp stamp-style is-earned"></span> Estilo <span class="stamp stamp-explore is-earned"></span> Exploração</p>
    ${
      view.lessons.length > 0
        ? `<h2 class="setting-heading">AULAS</h2><ul class="nb-lessons">${view.lessons
            .map(
              (lesson) =>
                `<li><strong class="${lesson.done ? 'is-done' : ''}">${escapeHtml(lesson.name)}</strong><span>${escapeHtml(lesson.done ? 'Concluída' : lesson.detail)}</span></li>`,
            )
            .join('')}</ul>`
        : ''
    }
    <h2 class="setting-heading">JAQUETAS</h2>
    <div class="nb-jackets">${jackets}</div>
  </div>`;
}

/** The first stamp still missing on a piste, with what is left to do. */
function nextGoal(stamps: readonly StampStatus[]): string {
  const next = stamps.find((stamp) => !stamp.earned);
  return next ? `${next.label}: ${next.hint}` : 'Pista completa';
}

export function bindNotebook(root: HTMLElement, equip: (id: string) => void): void {
  root.querySelectorAll<HTMLButtonElement>('[data-jacket]').forEach((button) =>
    button.addEventListener('click', () => {
      if (button.dataset.jacket) equip(button.dataset.jacket);
    }),
  );
}

/**
 * View models: the pure shaping the game controller used to do inline. Each
 * builder takes plain inputs (plus the notebook and the name lookups where a
 * rule needs them) and returns the plain data the overlays draw — pinned by
 * notebookView.test.ts.
 */

/** What buildTodayView reads off the live day. */
export interface TodayViewInput {
  /** The VacationClock's label ("Dia 3 · fim de tarde"). */
  clockLabel: string;
  weather: Weather;
  /** The sky at this point of the day (WeatherDay's momentLabel). */
  skyNow?: string;
  event: DayEvent | null;
  eventWon: boolean;
  /** Seconds really ridden off-piste today (the powder event's progress). */
  powderSec: number;
  /** Chairs used today (the event window reads them). */
  chairs: number;
  eventsWon: number;
}

/** Today as the lodge and the notebook page tell it. */
export function buildTodayView(input: TodayViewInput): TodayView {
  const event = input.event;
  const info = WEATHER_INFO[input.weather];
  return {
    clock: input.clockLabel,
    weather:
      input.skyNow && input.skyNow !== info.label
        ? `${info.label} · ${info.headline} · agora: ${input.skyNow}`
        : `${info.label} · ${info.headline}`,
    event: event
      ? {
          title: event.title,
          goal: event.goal,
          status: input.eventWon ? 'vencido' : eventWindowLabel(event, input.chairs),
          progress:
            event.kind === 'powder' && !input.eventWon
              ? `${Math.min(event.target, Math.floor(input.powderSec))}/${event.target} s`
              : '',
        }
      : null,
    eventsWon: input.eventsWon,
  };
}

/** What buildNotebookView reads off the notebook and the mountain content. */
export interface NotebookViewInput {
  notebook: Notebook;
  /** The pistes with game content, each with its trail-map badge. */
  pistes: ReadonlyArray<{ id: string; name: string; badge: string }>;
  /** Lesson ids offered on the mountain, in prompt order. */
  lessonIds: readonly string[];
  today: TodayView;
}

/** The notebook as the pause menu draws it. */
export function buildNotebookView(input: NotebookViewInput): NotebookView {
  const { notebook } = input;
  const next = notebook.nextTitle;
  return {
    title: notebook.title,
    nextTitle: next ? `${next.name} em ${next.missing}` : null,
    stampCount: notebook.stampCount,
    stampTotal: notebook.stampTotal,
    pistes: input.pistes.map((piste) => ({
      name: piste.name,
      badge: piste.badge,
      stamps: notebook.pisteStamps(piste.id),
    })),
    today: input.today,
    lessons: input.lessonIds.flatMap((lessonId) => {
      const lesson = LESSONS.find((l) => l.id === lessonId);
      return lesson
        ? [
            {
              name: lesson.name,
              detail: `${lesson.instructor} · ${lesson.where}`,
              done: notebook.lessonDone(lesson.id),
            },
          ]
        : [];
    }),
    jackets: JACKETS.map((jacket) => ({
      id: jacket.id,
      name: jacket.name,
      how: jacket.how,
      css: `#${(jacket.color ?? PLAYER_JACKET_COLOR).toString(16).padStart(6, '0')}`,
      unlocked: notebook.jacketUnlocked(jacket.id),
      equipped: notebook.jacket.id === jacket.id,
    })),
  };
}

/** What buildLodgeView reads off the clock, the notebook and the forecast. */
export interface LodgeViewInput {
  today: TodayView;
  /** Tomorrow's weather (the VacationClock day + 1). */
  forecastWeather: Weather;
  /** How tomorrow changes through the day (WeatherDay's dayArcLabel). */
  forecastArc?: string | null;
  dayOver: boolean;
  /** Today in numbers (the clock's summary). */
  runs: number;
  stamps: number;
  lessons: number;
  title: string;
  /** One stamp to chase per track (the notebook's suggestions). */
  suggestions: readonly StampStatus[];
  /** A piste's name for prose (from the mountain content). */
  pisteName: (pisteId: string) => string;
}

/** The lodge's view: today, and what to chase tomorrow. */
export function buildLodgeView(input: LodgeViewInput): LodgeView {
  const tomorrow = WEATHER_INFO[input.forecastWeather];
  return {
    today: input.today,
    forecast: input.forecastArc
      ? `${tomorrow.label} · ${tomorrow.headline} (${input.forecastArc})`
      : `${tomorrow.label} · ${tomorrow.headline}`,
    dayOver: input.dayOver,
    runs: input.runs,
    stamps: input.stamps,
    lessons: input.lessons,
    title: input.title,
    suggestions: input.suggestions.map((stamp) => ({
      piste: input.pisteName(stamp.pisteId),
      stamp,
    })),
  };
}

/** One legend piste row's inputs (content info plus the definition's bits). */
export interface TrailMapLegendPiste {
  info: PisteInfo;
  badge: LegendBadge;
  /** Length / average pitch (from the bundle's piste stats). */
  stats?: { lengthM: number; avgDeg: number };
  /** The start gate's position (from the definition's regions). */
  start?: { x: number; z: number };
  /** The piste's four stamps, earned or not. */
  stamps: readonly StampStatus[];
}

/** What buildTrailMapLegend reads off the definition, the content and the session. */
export interface TrailMapLegendInput {
  pistes: readonly TrailMapLegendPiste[];
  /** The mountain's lifts (the access lift is the one nearest each start). */
  lifts: ReadonlyArray<{ name: string; path: ReadonlyArray<{ x: number; y: number; z: number }> }>;
  /** Legend rows for the lifts (length / ride time), precomputed once. */
  liftRows: TrailMapLegend['lifts'];
  score: number;
  flakesGot: number;
  flakesTotal: number;
  notebookTitle: string;
  stampCount: number;
  stampTotal: number;
  clockLabel: string;
  /** Best time (s) per piste — the same store the start boards read. */
  bestOf: (pisteId: string) => number | null;
}

/** Legend rows for the trail map. */
export function buildTrailMapLegend(input: TrailMapLegendInput): TrailMapLegend {
  // Each lift's highest path point, computed once up front — never inside
  // the per-piste sort below.
  const liftTops = input.lifts.map((lift) => ({
    lift,
    top: lift.path.reduce(
      (highest, point) => (point.y > highest.y ? point : highest),
      lift.path[0]!,
    ),
  }));
  const distanceTo = (point: { x: number; z: number }, start: { x: number; z: number }): number =>
    Math.hypot(point.x - start.x, point.z - start.z);
  return {
    pistes: input.pistes.map(({ info, badge, stats, start, stamps }) => {
      const accessLift = start
        ? [...liftTops].sort((a, b) => distanceTo(a.top, start) - distanceTo(b.top, start))[0]?.lift
        : undefined;
      const best = input.bestOf(info.id);
      return {
        name: info.name,
        start: start ? { x: start.x, z: start.z } : undefined,
        access: accessLift
          ? `Lift mais próximo da largada: ${accessLift.name}`
          : 'Passe pelo portal de largada para iniciar.',
        targets: `Ouro ${formatRunTime(info.medals[0])} · Prata ${formatRunTime(info.medals[1])} · Bronze ${formatRunTime(info.medals[2])}`,
        badge,
        lengthKm: (stats?.lengthM ?? 0) / 1000,
        avgDeg: stats?.avgDeg ?? 0,
        best: best === null ? null : formatRunTime(best),
        medal: best === null ? null : medalFor(best, info.medals),
        stamps: [...stamps],
      };
    }),
    lifts: input.liftRows,
    score: input.score,
    flakes: `❄ ${input.flakesGot}/${input.flakesTotal}`,
    notebook: `${input.notebookTitle} · ${input.stampCount}/${input.stampTotal} carimbos · ${input.clockLabel}`,
  };
}

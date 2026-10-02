import type { StampStatus } from '../simulation/game/Notebook';
import { escapeHtml } from './escapeHtml';

/** Today: the clock, the weather and the event of the day (plain data). */
export interface TodayView {
  /** "Dia 3 · fim de tarde · cadeira 6/7". */
  clock: string;
  /** "nevando · dia de linhas limpas". */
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

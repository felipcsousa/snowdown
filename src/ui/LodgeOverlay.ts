import { escapeHtml } from './escapeHtml';
import { icon } from './icons';
import { MenuNavigation } from './MenuNavigation';
import { stampMark, todayMarkup, type TodayView } from './notebookView';
import type { StampStatus } from '../simulation/game/Notebook';

/** The lodge as the overlay draws it (plain data). */
export interface LodgeView {
  today: TodayView;
  /** Tomorrow's weather ("nevando · dia de linhas limpas"). */
  forecast: string;
  /** True once the last chair was used: the lodge is where the day ends. */
  dayOver: boolean;
  /** Today in numbers. */
  runs: number;
  stamps: number;
  lessons: number;
  title: string;
  /** One stamp to chase per track, each with its piste's name. */
  suggestions: Array<{ piste: string; stamp: StampStatus }>;
}

/**
 * The lodge (interact at its door): what today amounted to, what to chase
 * tomorrow, and the night's sleep that starts the next day. Modal — the app
 * pauses the mountain while it is open.
 */
export class LodgeOverlay {
  private readonly root = document.createElement('div');
  private navigation: MenuNavigation | null = null;
  private returnFocus: HTMLElement | null = null;

  constructor(
    parent: HTMLElement,
    private readonly actions: {
      view: () => LodgeView;
      sleep: () => void;
      /** Opened / closed (the app pauses and resumes the mountain). */
      changed: (open: boolean) => void;
    },
  ) {
    this.root.className = 'presentation-overlay lodge-overlay';
    this.root.hidden = true;
    this.root.setAttribute('role', 'dialog');
    this.root.setAttribute('aria-modal', 'true');
    this.root.setAttribute('aria-label', 'Alojamento');
    parent.append(this.root);
  }

  get visible(): boolean {
    return !this.root.hidden;
  }

  open(): void {
    if (this.visible) return;
    this.returnFocus = document.activeElement as HTMLElement;
    this.root.hidden = false;
    this.render();
    this.navigation = new MenuNavigation(this.root, () => this.close());
    this.actions.changed(true);
  }

  close(): void {
    if (!this.visible) return;
    this.root.hidden = true;
    this.navigation?.dispose();
    this.navigation = null;
    this.returnFocus?.focus();
    this.actions.changed(false);
  }

  dispose(): void {
    this.navigation?.dispose();
    this.root.remove();
  }

  private render(): void {
    const view = this.actions.view();
    const count = (n: number, one: string, many: string): string =>
      `<strong>${n}</strong> ${n === 1 ? one : many}`;
    const suggestions = view.suggestions
      .map(
        ({ piste, stamp }) =>
          `<li>${stampMark(stamp)}<span><strong>${escapeHtml(piste)}</strong> · ${escapeHtml(`${stamp.label}: ${stamp.hint}`)}</span></li>`,
      )
      .join('');
    this.root.innerHTML = `<section class="presentation-panel"><div class="panel-brand">${icon('mountain')} PINEPEAK</div><h1>ALOJAMENTO</h1>
      <div class="lodge">
        ${todayMarkup(view.today)}
        <p class="lodge-today">Hoje: ${count(view.runs, 'descida', 'descidas')} · ${count(view.stamps, 'carimbo', 'carimbos')} · ${count(view.lessons, 'aula', 'aulas')} · ${escapeHtml(view.title)}</p>
        ${
          suggestions
            ? `<h2 class="setting-heading">AMANHÃ · ${escapeHtml(view.forecast)}</h2><ul class="lodge-plan">${suggestions}</ul>`
            : `<p class="lodge-today">Amanhã: ${escapeHtml(view.forecast)}. Caderno completo, a montanha é sua.</p>`
        }
      </div>
      <nav class="pause-actions">
        <button data-action="sleep" class="${view.dayOver ? 'primary-action' : ''}">Dormir até amanhã</button>
        <button data-action="close" class="${view.dayOver ? '' : 'primary-action'}">Voltar à montanha ${icon('arrow')}</button>
      </nav></section>`;
    this.root.querySelector('[data-action="sleep"]')?.addEventListener('click', () => {
      this.actions.sleep();
      this.close();
    });
    this.root.querySelector('[data-action="close"]')?.addEventListener('click', () => this.close());
  }
}

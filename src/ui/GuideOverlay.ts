import { escapeHtml } from './escapeHtml';
import { icon } from './icons';
import { MenuNavigation } from './MenuNavigation';

/** What the heliski guide has to say (plain data). */
export interface GuideView {
  requirements: Array<{ label: string; done: boolean }>;
  cleared: boolean;
}

/**
 * The heliski guide (interact beside them on the plaza): the list of what
 * the expedition asks for, ticked as the rider proves it. Modal — the app
 * pauses the mountain while it is open.
 */
export class GuideOverlay {
  private readonly root = document.createElement('div');
  private navigation: MenuNavigation | null = null;
  private returnFocus: HTMLElement | null = null;

  constructor(
    parent: HTMLElement,
    private readonly actions: {
      view: () => GuideView;
      /** Opened / closed (the app pauses and resumes the mountain). */
      changed: (open: boolean) => void;
    },
  ) {
    this.root.className = 'presentation-overlay guide-overlay';
    this.root.hidden = true;
    this.root.setAttribute('role', 'dialog');
    this.root.setAttribute('aria-modal', 'true');
    this.root.setAttribute('aria-label', 'Guia de heliski');
    parent.append(this.root);
  }

  get visible(): boolean {
    return !this.root.hidden;
  }

  open(): void {
    if (this.visible) return;
    this.returnFocus = document.activeElement as HTMLElement;
    this.root.hidden = false;
    const view = this.actions.view();
    const done = view.requirements.filter((r) => r.done).length;
    const list = view.requirements
      .map(
        (r) =>
          `<li class="${r.done ? 'is-done' : ''}"><span class="guide-tick" aria-hidden="true">${r.done ? '✓' : ''}</span>${escapeHtml(r.label)}<span class="visually-hidden">${r.done ? ' (feito)' : ' (falta)'}</span></li>`,
      )
      .join('');
    this.root.innerHTML = `<section class="presentation-panel"><div class="panel-brand">${icon('mountain')} PINEPEAK</div><h1>HELISKI</h1>
      <div class="lodge">
        <p class="lodge-today">${
          view.cleared
            ? 'Você está liberado. Quando o helicóptero voltar a voar, seu lugar é o primeiro.'
            : 'O helicóptero leva quem a montanha já conhece. Mostre isto e eu libero você:'
        }</p>
        <ul class="guide-list">${list}</ul>
        <p class="lodge-today">${done} de ${view.requirements.length} · ${view.cleared ? 'liberado para a expedição' : 'tudo se prova na Ridge Run'}</p>
      </div>
      <nav class="pause-actions"><button data-action="close" class="primary-action">Voltar à montanha ${icon('arrow')}</button></nav></section>`;
    this.root.querySelector('[data-action="close"]')?.addEventListener('click', () => this.close());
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
}

import { escapeHtml } from './escapeHtml';
import { icon } from './icons';
import { ModalOverlay } from './ModalOverlay';

/** What the heliski guide has to say (plain data). */
export interface GuideView {
  requirements: Array<{ label: string; done: boolean }>;
  cleared: boolean;
}

/**
 * The heliski guide (interact beside them on the plaza): the list of what
 * the expedition asks for, ticked as the rider proves it. Modal — the app
 * pauses the mountain while it is open. Visibility, focus capture/restore
 * and the changed() report live in ModalOverlay.
 */
export class GuideOverlay extends ModalOverlay {
  constructor(
    parent: HTMLElement,
    private readonly actions: {
      view: () => GuideView;
      /** Opened / closed (the app pauses and resumes the mountain). */
      changed: (open: boolean) => void;
    },
  ) {
    super(parent, {
      className: 'presentation-overlay guide-overlay',
      ariaLabel: 'Guia de heliski',
      onChange: actions.changed,
    });
  }

  override open(): void {
    if (this.visible) return;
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
    super.open();
  }

  override close(): void {
    super.close();
  }
}

import { MenuNavigation } from './MenuNavigation';
import { bindSettings, controlsMarkup, settingsMarkup } from './settingsView';
import type { PreferenceStore } from './preferences';
import { icon } from './icons';

export class PresentationMenu {
  private root = document.createElement('div');
  private navigation: MenuNavigation;
  private page: 'pause' | 'settings' | 'controls' = 'pause';
  private returnFocus: HTMLElement | null = null;
  constructor(
    parent: HTMLElement,
    private store: PreferenceStore,
    private actions: {
      resume: () => void;
      map: () => void;
      result: () => void;
      hasResult: () => boolean;
      title: () => void;
      changed: () => void;
      cue: (name: 'confirm' | 'back' | 'focus') => void;
    },
  ) {
    this.root.className = 'presentation-overlay';
    this.root.hidden = true;
    this.root.setAttribute('role', 'dialog');
    this.root.setAttribute('aria-modal', 'true');
    this.root.setAttribute('aria-label', 'Menu de pausa');
    parent.append(this.root);
    this.navigation = new MenuNavigation(this.root, () => this.back());
    this.root.addEventListener('focusin', () => actions.cue('focus'));
  }
  get visible(): boolean {
    return !this.root.hidden;
  }
  show(): void {
    this.returnFocus = document.activeElement as HTMLElement;
    this.page = 'pause';
    this.root.hidden = false;
    this.render();
    this.actions.cue('confirm');
  }
  hide(): void {
    this.root.hidden = true;
    this.returnFocus?.focus();
  }
  private back(): void {
    if (this.page !== 'pause') {
      this.page = 'pause';
      this.render();
      this.actions.cue('back');
    } else this.actions.resume();
  }
  private render(): void {
    const title =
      this.page === 'pause' ? 'PAUSADO' : this.page === 'settings' ? 'CONFIGURAÇÕES' : 'CONTROLES';
    this.root.innerHTML = `<section class="presentation-panel"><div class="panel-brand">${icon('mountain')} PINEPEAK</div><h1>${title}</h1>
      ${
        this.page === 'settings'
          ? settingsMarkup(this.store)
          : this.page === 'controls'
            ? controlsMarkup()
            : `<nav class="pause-actions">
      <button data-action="resume" class="primary-action">Continuar ${icon('arrow')}</button><button data-action="map">Mapa da montanha</button>
      <button data-action="result" ${this.actions.hasResult() ? '' : 'disabled'}>Última descida</button>
      <button data-action="settings">Configurações</button><button data-action="controls">Como jogar</button><button data-action="title">Voltar ao início</button></nav>`
      }
      ${this.page !== 'pause' ? '<button data-action="back" class="quiet-action">Voltar</button>' : '<p class="menu-footnote">Esc para continuar · D-pad para navegar · A para escolher</p>'}</section>`;
    bindSettings(this.root, this.store, this.actions.changed);
    this.root.querySelectorAll<HTMLButtonElement>('[data-action]').forEach((button) =>
      button.addEventListener('click', () => {
        this.actions.cue('confirm');
        const action = button.dataset.action;
        if (action === 'back') this.back();
        else if (action === 'settings' || action === 'controls') {
          this.page = action;
          this.render();
        } else if (
          action === 'resume' ||
          action === 'map' ||
          action === 'result' ||
          action === 'title'
        )
          this.actions[action]();
      }),
    );
    this.navigation.focusFirst();
  }
  dispose(): void {
    this.navigation.dispose();
    this.root.remove();
  }
}

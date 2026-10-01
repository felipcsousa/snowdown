import type { ControlMode } from '../simulation/controls/ControlTypes';
import { loadStance, saveStance, type Stance } from '../render/stance';
import { MenuNavigation } from './MenuNavigation';
import { bindSettings, controlsMarkup, settingsMarkup } from './settingsView';
import type { PreferenceStore } from './preferences';
import { icon } from './icons';

export class ModeMenu {
  private element = document.createElement('div');
  private stage = document.createElement('div');
  private navigation: MenuNavigation;
  private chosen = false;
  private stance: Stance = loadStance();
  private mode: ControlMode = 'simple';
  private page: 'home' | 'prepare' | 'settings' | 'controls' = 'home';
  constructor(
    parent: HTMLElement,
    private onSelect: (mode: ControlMode) => void,
    private store: PreferenceStore,
    private cue: (name: 'confirm' | 'focus' | 'back') => void,
  ) {
    this.element.className = 'mode-menu';
    // The backdrop outlives page changes: a film of the mountain itself
    // (recorded from the game's renderer), not re-created on every render.
    const assets = `${import.meta.env.BASE_URL}assets/presentation/`;
    const art = document.createElement('video');
    art.className = 'menu-art';
    art.muted = true;
    art.loop = true;
    art.playsInline = true;
    art.setAttribute('aria-hidden', 'true');
    art.poster = `${assets}pinepeak-menu.jpg`;
    art.preload = 'auto';
    // Desktop and phone alike. Browsers decide on autoplay from the muted
    // ATTRIBUTE at load, so it is set as one, and play() is asked again once
    // the element is in the page and has data.
    art.setAttribute('muted', '');
    art.setAttribute('playsinline', '');
    const start = (): void => {
      if (art.src && art.paused) void art.play().catch(() => undefined);
    };
    if (!store.value.reducedMotion) {
      art.autoplay = true;
      art.src = `${assets}pinepeak-menu.mp4`;
      art.addEventListener('canplay', start);
      this.element.addEventListener('keydown', start);
    }
    // Autoplay can be refused until a gesture (data saver, some webviews).
    this.element.addEventListener('pointerdown', start, { passive: true });
    const shade = document.createElement('div');
    shade.className = 'menu-shade';
    this.stage.className = 'menu-stage';
    this.element.append(art, shade, this.stage);
    parent.append(this.element);
    start();
    try {
      this.mode = localStorage.getItem('pinepeak.mode') === 'pro' ? 'pro' : 'simple';
    } catch {
      /* default */
    }
    this.navigation = new MenuNavigation(this.element, () => {
      if (this.chosen) return;
      this.page = 'home';
      this.render();
      this.cue('back');
    });
    this.element.addEventListener('focusin', () => cue('focus'));
    this.render();
  }
  private render(): void {
    this.element.dataset.page = this.page;
    const heading =
      this.page === 'prepare'
        ? 'ESCOLHA SEU ESTILO'
        : this.page === 'settings'
          ? 'CONFIGURAÇÕES'
          : 'CONTROLES';
    const brand =
      this.page === 'home'
        ? `<div class="menu-brand"><div class="brand-mark">${icon('mountain')} PINEPEAK MOUNTAIN RESORT</div><h1>SNOWDOWN</h1></div>`
        : `<div class="menu-brand"><div class="brand-mark">${icon('mountain')} PINEPEAK</div><h1>${heading}</h1>
      <p class="menu-tag">${this.page === 'prepare' ? 'ASSISTIDO OU PRO · REGULAR OU GOOFY' : 'PINEPEAK MOUNTAIN RESORT'}</p></div>`;
    this.stage.innerHTML = `<div class="menu-content">${brand}
      ${
        this.page === 'home'
          ? `<nav class="title-actions"><button class="primary-action" data-action="prepare">Jogar ${icon('arrow')}</button><div class="title-secondary"><button class="link-action" data-action="settings">Configurações</button><button class="link-action" data-action="controls">Como jogar</button></div></nav>`
          : this.page === 'prepare'
            ? `<div class="mode-options"><button data-mode="simple" class="${this.mode === 'simple' ? 'is-selected' : ''}" aria-pressed="${this.mode === 'simple'}"><strong>Assistido</strong><span>Você faz as curvas. A assistência cuida da borda e do peso.</span></button><button data-mode="pro" class="${this.mode === 'pro' ? 'is-selected' : ''}" aria-pressed="${this.mode === 'pro'}"><strong>Pro</strong><span>Controle a borda e o peso para dominar o carving.</span></button></div>
      <div class="stance-picker" role="radiogroup" aria-label="Pé da frente"><span class="stance-label">Pé da frente</span>${(['regular', 'goofy'] as const).map((stance) => `<button data-stance="${stance}" role="radio" aria-checked="${this.stance === stance}" class="${this.stance === stance ? 'is-selected' : ''}">${stanceBoard(stance)}<strong>${stance === 'regular' ? 'Regular' : 'Goofy'}</strong><em>${stance === 'regular' ? 'esquerdo' : 'direito'} à frente</em></button>`).join('')}</div><button class="primary-action" data-action="start">Entrar na montanha ${icon('arrow')}</button>`
            : this.page === 'settings'
              ? settingsMarkup(this.store)
              : controlsMarkup()
      }
      ${this.page !== 'home' ? '<button class="quiet-action" data-action="home">Voltar</button>' : ''}
      <p class="menu-footnote"><kbd>↑ ↓</kbd> Navegar <kbd>Enter / A</kbd> Escolher <kbd>Esc / B</kbd> Voltar</p></div>`;
    bindSettings(this.element, this.store, () => this.cue('confirm'));
    this.element.querySelectorAll<HTMLButtonElement>('[data-action]').forEach((button) =>
      button.addEventListener('click', () => {
        this.cue('confirm');
        const action = button.dataset.action;
        if (action === 'start') this.emit();
        else if (
          action === 'home' ||
          action === 'prepare' ||
          action === 'settings' ||
          action === 'controls'
        ) {
          this.page = action;
          this.render();
        }
      }),
    );
    this.element.querySelectorAll<HTMLButtonElement>('[data-mode]').forEach((button) =>
      button.addEventListener('click', () => {
        this.mode = button.dataset.mode as ControlMode;
        this.cue('confirm');
        this.render();
        this.element.querySelector<HTMLButtonElement>(`[data-mode="${this.mode}"]`)?.focus();
      }),
    );
    this.element.querySelectorAll<HTMLButtonElement>('[data-stance]').forEach((button) =>
      button.addEventListener('click', () => {
        this.stance = button.dataset.stance as Stance;
        saveStance(this.stance);
        this.cue('confirm');
        this.render();
        this.element.querySelector<HTMLButtonElement>(`[data-stance="${this.stance}"]`)?.focus();
      }),
    );
    this.navigation.focusFirst();
  }
  setStage(text: string): void {
    const status = this.element.querySelector('.loading-stage');
    if (status) status.textContent = text;
  }
  showError(): void {
    this.chosen = false;
    this.element.classList.remove('is-loading');
    this.render();
    const note = this.element.querySelector('.menu-tag');
    if (note) note.textContent = 'Não foi possível preparar a montanha. Tente novamente.';
  }
  private emit(): void {
    if (this.chosen) return;
    this.chosen = true;
    saveStance(this.stance);
    try {
      localStorage.setItem('pinepeak.mode', this.mode);
    } catch {
      /* session only */
    }
    this.element.classList.add('is-loading');
    this.element.querySelector('.menu-content')!.innerHTML =
      `<div class="brand-mark">${icon('mountain')} PINEPEAK</div><h1>PREPARANDO<br>A MONTANHA</h1><div class="loading-line"></div><p class="loading-stage" role="status">Preparando as pistas…</p>`;
    this.onSelect(this.mode);
  }
  dispose(): void {
    this.navigation.dispose();
    this.element.classList.add('is-leaving');
    window.setTimeout(() => this.element.remove(), 450);
  }
}
/** Top view of the board: nose to the right, front binding highlighted. */
function stanceBoard(stance: Stance): string {
  // Riding toward the nose (right): the front foot sits on the nose side.
  const front = stance === 'regular' ? 'E' : 'D';
  const back = stance === 'regular' ? 'D' : 'E';
  return `<svg class="stance-board" viewBox="0 0 120 34" aria-hidden="true">
    <rect x="4" y="7" width="112" height="20" rx="10" class="deck"/>
    <path d="M110 17 l8 0 m-4 -4 l4 4 l-4 4" class="arrow"/>
    <rect x="26" y="9" width="14" height="16" rx="3" class="binding"/>
    <rect x="76" y="9" width="14" height="16" rx="3" class="binding front"/>
    <text x="33" y="21" class="foot">${back}</text>
    <text x="83" y="21" class="foot">${front}</text>
  </svg>`;
}

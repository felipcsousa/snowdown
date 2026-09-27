import type { ControlMode } from '../simulation/controls/ControlTypes';
import { loadStance, saveStance, type Stance } from '../render/stance';

/**
 * Title screen + pre-run mode selection. Owns its DOM and key handling;
 * emits the chosen mode once, then shows a loading state until the caller
 * disposes it (the mountain is generated while the title stays up).
 */
export class ModeMenu {
  private readonly element: HTMLDivElement;
  private readonly onKeyDown: (e: KeyboardEvent) => void;
  private chosen = false;
  private stance: Stance = 'regular';

  constructor(
    parent: HTMLElement,
    private readonly onSelect: (mode: ControlMode) => void,
  ) {
    this.element = document.createElement('div');
    this.element.className = 'mode-menu';
    this.element.innerHTML = `
      <div class="menu-sky"></div>
      <svg class="menu-peaks" viewBox="0 0 1200 300" preserveAspectRatio="none" aria-hidden="true">
        <polygon class="far" points="0,300 0,190 120,120 210,170 330,70 450,160 560,95 690,175 790,60 910,150 1030,90 1200,170 1200,300"/>
        <polygon class="snowcap" points="330,70 300,98 322,94 342,104 365,92"/>
        <polygon class="snowcap" points="790,60 758,92 782,86 800,98 826,84"/>
        <polygon class="near" points="0,300 0,240 160,200 300,235 470,180 640,230 820,190 1000,240 1200,210 1200,300"/>
      </svg>
      <div class="menu-content">
        <div class="menu-brand">
          <div class="menu-logo">▲</div>
          <h1>SNOWDOWN</h1>
          <p class="menu-tag">PINEPEAK MOUNTAIN RESORT</p>
        </div>
        <div class="mode-options">
          <button type="button" data-mode="simple">
            <strong>SIMPLE</strong>
            <span>Você só direciona — o assistente cuida de borda, peso e pressão.</span>
            <em>Recomendado · tecla 1</em>
          </button>
          <button type="button" data-mode="pro">
            <strong>PRO</strong>
            <span>Você controla a borda (Q/E) e o peso (W/S) — carving limpo mantém a velocidade.</span>
            <em>Para experientes · tecla 2</em>
          </button>
        </div>
        <div class="stance-picker" role="radiogroup" aria-label="Pé da frente">
          <span class="stance-label">Pé da frente <kbd>G</kbd></span>
          <button type="button" data-stance="regular" role="radio">
            ${stanceBoard('regular')}
            <strong>Regular</strong><em>esquerdo à frente</em>
          </button>
          <button type="button" data-stance="goofy" role="radio">
            ${stanceBoard('goofy')}
            <strong>Goofy</strong><em>direito à frente</em>
          </button>
        </div>
        <div class="menu-controls">
          <div><kbd>A</kbd><kbd>D</kbd> curvas</div>
          <div><kbd>Espaço</kbd> pular</div>
          <div><kbd>A</kbd><kbd>D</kbd> no ar: girar</div>
          <div><kbd>C</kbd> agachar · grab</div>
          <div><kbd>Shift</kbd> frear</div>
          <div><kbd>V</kbd> remar · segure: a pé</div>
          <div><kbd>F</kbd> pegar o lift</div>
          <div><kbd>M</kbd> mapa de pistas</div>
        </div>
        <p class="mode-hint">Desça as 5 pistas atrás de medalhas · acerte giros para pontuar · colete ❄</p>
        <p class="menu-loading">Preparando as pistas…</p>
      </div>`;

    this.element.querySelectorAll<HTMLButtonElement>('button[data-mode]').forEach((button) => {
      button.addEventListener('click', () => this.emit(button.dataset.mode as ControlMode));
    });

    this.element.querySelectorAll<HTMLButtonElement>('button[data-stance]').forEach((button) => {
      button.addEventListener('click', () => this.setStance(button.dataset.stance as Stance));
    });
    this.setStance(loadStance());

    this.onKeyDown = (e: KeyboardEvent) => {
      if (e.code === 'Digit1') this.emit('simple');
      if (e.code === 'Digit2') this.emit('pro');
      if (e.code === 'KeyG') this.setStance(this.stance === 'regular' ? 'goofy' : 'regular');
    };
    window.addEventListener('keydown', this.onKeyDown);

    parent.appendChild(this.element);
  }

  dispose(): void {
    window.removeEventListener('keydown', this.onKeyDown);
    this.element.classList.add('is-leaving');
    window.setTimeout(() => this.element.remove(), 450);
  }

  private setStance(stance: Stance): void {
    if (this.chosen) return;
    this.stance = stance;
    saveStance(stance);
    this.element.querySelectorAll<HTMLButtonElement>('button[data-stance]').forEach((button) => {
      const on = button.dataset.stance === stance;
      button.classList.toggle('is-selected', on);
      button.setAttribute('aria-checked', String(on));
    });
  }

  private emit(mode: ControlMode): void {
    if (this.chosen) return;
    this.chosen = true;
    this.element.classList.add('is-loading');
    // Let the loading state paint before the (synchronous) world bake.
    window.requestAnimationFrame(() => window.setTimeout(() => this.onSelect(mode), 30));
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

import type { ControlMode } from '../simulation/controls/ControlTypes';

/**
 * Title screen + pre-run mode selection. Owns its DOM and key handling;
 * emits the chosen mode once, then shows a loading state until the caller
 * disposes it (the mountain is generated while the title stays up).
 */
export class ModeMenu {
  private readonly element: HTMLDivElement;
  private readonly onKeyDown: (e: KeyboardEvent) => void;
  private chosen = false;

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
            <span>Steer and the assist handles edges, weight and pressure.</span>
            <em>Recommended · key 1</em>
          </button>
          <button type="button" data-mode="pro">
            <strong>PRO</strong>
            <span>You set the edge (Q/E) and weight (W/S) — clean carves keep speed.</span>
            <em>For riders · key 2</em>
          </button>
        </div>
        <div class="menu-controls">
          <div><kbd>A</kbd><kbd>D</kbd> carve</div>
          <div><kbd>Space</kbd> jump</div>
          <div><kbd>A</kbd><kbd>D</kbd> in the air: spin</div>
          <div><kbd>C</kbd> tuck · grab</div>
          <div><kbd>Shift</kbd> brake</div>
          <div><kbd>V</kbd> skate</div>
          <div><kbd>F</kbd> ride the lift</div>
          <div><kbd>R</kbd> restart</div>
        </div>
        <p class="mode-hint">Race the five runs for medals · land spins for points · collect ❄</p>
        <p class="menu-loading">Grooming the pistes…</p>
      </div>`;

    this.element.querySelectorAll<HTMLButtonElement>('button[data-mode]').forEach((button) => {
      button.addEventListener('click', () => this.emit(button.dataset.mode as ControlMode));
    });

    this.onKeyDown = (e: KeyboardEvent) => {
      if (e.code === 'Digit1') this.emit('simple');
      if (e.code === 'Digit2') this.emit('pro');
    };
    window.addEventListener('keydown', this.onKeyDown);

    parent.appendChild(this.element);
  }

  dispose(): void {
    window.removeEventListener('keydown', this.onKeyDown);
    this.element.classList.add('is-leaving');
    window.setTimeout(() => this.element.remove(), 450);
  }

  private emit(mode: ControlMode): void {
    if (this.chosen) return;
    this.chosen = true;
    this.element.classList.add('is-loading');
    // Let the loading state paint before the (synchronous) world bake.
    window.requestAnimationFrame(() => window.setTimeout(() => this.onSelect(mode), 30));
  }
}

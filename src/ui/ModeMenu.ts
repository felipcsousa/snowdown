import type { ControlMode } from '../simulation/controls/ControlTypes';

/**
 * Pre-run mode selection screen. Owns its DOM and key handling; emits the
 * chosen mode once and then it's the caller's job to dispose it. Living in
 * src/ui keeps GameApp a pure orchestrator.
 */
export class ModeMenu {
  private readonly element: HTMLDivElement;
  private readonly onKeyDown: (e: KeyboardEvent) => void;

  constructor(
    parent: HTMLElement,
    private readonly onSelect: (mode: ControlMode) => void,
  ) {
    this.element = document.createElement('div');
    this.element.className = 'mode-menu';
    this.element.innerHTML = `
      <h1>SNOWDOWN</h1>
      <p>escolha o controle da corrida</p>
      <div class="mode-options">
        <button type="button" data-mode="simple">
          <strong>SIMPLE</strong>
          <span>A/D steer · Shift freio · C tuck · Espaço pop</span>
          <span>o assist coloca edge, peso e pressão</span>
        </button>
        <button type="button" data-mode="pro">
          <strong>PRO</strong>
          <span>A/D lean · W/S peso · Q/E heel·toe · Shift skid</span>
          <span>virar é colocar edge — sem atalhos</span>
        </button>
      </div>
      <p class="mode-hint">teclas 1 / 2 · R durante a corrida volta aqui</p>`;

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
    this.element.remove();
  }

  private emit(mode: ControlMode): void {
    this.onSelect(mode);
  }
}

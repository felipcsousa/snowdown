import type { InputSnapshot } from '../simulation/state/InputSnapshot';

/** One hint per stage, per device. */
const MESSAGES: Record<'keyboard' | 'gamepad' | 'touch', [string, string, string]> = {
  touch: [
    'Polegar esquerdo: arraste para os lados para curvar',
    'Segure Saltar e solte · para trás freia · para a frente rema',
    'II pausa · Mapa mostra pistas e lifts',
  ],
  gamepad: [
    'Use o stick esquerdo para fazer curvas',
    'A para saltar · stick para girar no ar',
    'Menu para pausar · encontre pistas e lifts no mapa',
  ],
  keyboard: [
    'A / D para fazer curvas',
    'Espaço para saltar · A / D para girar no ar',
    'M abre o mapa · Esc pausa a descida',
  ],
};

/** First-ride hints advance from actual input, and never compete with a contextual prompt. */
export class RideGuide {
  private root = document.createElement('div');
  private stage = 0;
  private age = 0;
  private finished = false;
  constructor(parent: HTMLElement) {
    try {
      this.finished = localStorage.getItem('pinepeak.guide') === 'done';
    } catch {
      /* session only */
    }
    this.root.className = 'ride-guide';
    this.root.hidden = true;
    parent.append(this.root);
  }
  update(input: InputSnapshot, dt: number, contextualPrompt: boolean): void {
    if (this.finished) return;
    this.age += Math.min(dt, 0.1);
    const completed =
      this.stage === 0
        ? Math.abs(input.moveRight) > 0.2
        : this.stage === 1
          ? input.jumpPressed
          : this.age > 6;
    if (completed || this.age > 12) {
      this.stage++;
      this.age = 0;
      this.root.hidden = true;
      if (this.stage > 2) {
        this.finished = true;
        try {
          localStorage.setItem('pinepeak.guide', 'done');
        } catch {
          /* session only */
        }
        return;
      }
    }
    const device = document.body.dataset.inputDevice;
    const messages =
      device === 'touch' || device === 'gamepad' ? MESSAGES[device] : MESSAGES.keyboard;
    this.root.textContent = messages[this.stage]!;
    this.root.hidden = contextualPrompt || this.age < 1.5;
  }
  dispose(): void {
    this.root.remove();
  }
}

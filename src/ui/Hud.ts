/**
 * Gameplay HUD: FPS, simulation tick, position, velocity, grounded state,
 * edge regime, run indicator, lift prompt and the simulation clock. Dumb DOM
 * view — GameApp assembles.
 */
export interface HudData {
  fps: number;
  tick: number;
  elapsedSec: number;
  fixedDtMs: number;
  accumulatorMs: number;
  alpha: number;
  position: { x: number; y: number; z: number };
  /** Rider speed in km/h — the primary periphery readout (m/s lives in the
   *  debug overlay only). */
  speedKmh: number;
  grounded: boolean;
  /** e.g. CLEAN CARVE / PARTIAL SKID / FULL SKID. */
  edgeState: string;
  edgeStateTone: 'good' | 'warn' | 'bad' | 'info';
  /** Rider condition (P8): RIDING / FALLEN / RECOVERING. */
  condition: string;
  conditionTone: 'good' | 'warn' | 'bad' | 'info';
  /** Current controller mode: SIMPLE or PRO. */
  mode: string;
  /** Piste context line (current/nearest + distance). */
  pisteLine: string;
  /** Run indicator line, e.g. "RUN 2 · 01:23.4". Empty when no run. */
  runLine: string;
  /** Center-bottom contextual prompt (lift boarding etc.). Empty = hidden. */
  prompt: string;
}

export class Hud {
  private readonly root: HTMLElement;
  private readonly fpsEl: HTMLSpanElement;
  private readonly tickEl: HTMLSpanElement;
  private readonly clockEl: HTMLSpanElement;
  private readonly posEl: HTMLSpanElement;
  private readonly speedEl: HTMLSpanElement;
  private readonly groundedEl: HTMLSpanElement;
  private readonly edgeEl: HTMLSpanElement;
  private readonly conditionEl: HTMLSpanElement;
  private readonly modeEl: HTMLSpanElement;
  private readonly pisteEl: HTMLSpanElement;
  private readonly runEl: HTMLSpanElement;
  private readonly promptEl: HTMLDivElement;

  constructor(parent: HTMLElement) {
    this.root = document.createElement('div');
    this.root.className = 'hud';

    const topLeft = panel('hud-panel hud-top-left');
    const topRight = panel('hud-panel hud-top-right');
    const bottomLeft = panel('hud-panel hud-bottom-left');

    this.fpsEl = row(topLeft, 'FPS');
    this.modeEl = row(topLeft, 'MODE');
    this.runEl = row(topLeft, 'RUN');
    this.pisteEl = row(topLeft, 'PISTE');
    this.tickEl = row(topRight, 'TICK');
    this.clockEl = row(topRight, 'CLOCK');
    this.posEl = row(bottomLeft, 'POS');
    // km/h is the primary readout — big and periphery-legible; the raw m/s
    // vector stays in the debug overlay (F3).
    this.speedEl = row(bottomLeft, 'SPD');
    this.speedEl.className = 'hud-value hud-speed';
    this.groundedEl = row(bottomLeft, 'GND');
    this.edgeEl = row(bottomLeft, 'EDGE');
    this.conditionEl = row(bottomLeft, 'RIDER');

    this.promptEl = document.createElement('div');
    this.promptEl.className = 'hud-prompt';

    this.root.append(topLeft, topRight, bottomLeft, this.promptEl);
    parent.appendChild(this.root);
  }

  update(data: HudData): void {
    this.fpsEl.textContent = `${data.fps}`;
    this.tickEl.textContent = `${data.tick}`;
    this.clockEl.textContent =
      `${data.elapsedSec.toFixed(2)}s · dt ${data.fixedDtMs.toFixed(2)}ms · ` +
      `acc ${data.accumulatorMs.toFixed(2)}ms · α ${data.alpha.toFixed(2)}`;
    this.posEl.textContent = `${data.position.x.toFixed(2)}, ${data.position.y.toFixed(2)}, ${data.position.z.toFixed(2)}`;
    this.speedEl.textContent = `${Math.round(data.speedKmh)} km/h`;
    this.groundedEl.textContent = data.grounded ? 'sim' : 'não';
    this.groundedEl.style.color = data.grounded ? '#9fe6a0' : '#f2c98a';
    this.edgeEl.textContent = data.edgeState;
    this.edgeEl.className = `hud-value hud-edge tone-${data.edgeStateTone}`;
    this.conditionEl.textContent = data.condition;
    this.conditionEl.className = `hud-value tone-${data.conditionTone}`;
    this.modeEl.textContent = data.mode.toUpperCase();
    this.pisteEl.textContent = data.pisteLine;
    this.runEl.textContent = data.runLine;
    this.promptEl.textContent = data.prompt;
    this.promptEl.style.display = data.prompt ? 'block' : 'none';
  }

  dispose(): void {
    this.root.remove();
  }
}

function panel(className: string): HTMLDivElement {
  const el = document.createElement('div');
  el.className = className;
  return el;
}

function row(panelEl: HTMLDivElement, label: string): HTMLSpanElement {
  const rowEl = document.createElement('div');
  rowEl.className = 'hud-row';
  const labelEl = document.createElement('span');
  labelEl.className = 'hud-label';
  labelEl.textContent = label;
  const valueEl = document.createElement('span');
  valueEl.className = 'hud-value';
  rowEl.append(labelEl, valueEl);
  panelEl.appendChild(rowEl);
  return valueEl;
}

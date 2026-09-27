import type { CompletedRun } from '../simulation/runs/RunSystem';
import type { RunResult } from '../simulation/game/GameSession';
import { formatKm, formatRunTime } from './format';

const MEDAL_LABEL = { gold: '🥇 GOLD', silver: '🥈 SILVER', bronze: '🥉 BRONZE' } as const;

/**
 * Non-blocking run result (P7 §13): freezes and shows the stats of the run
 * that just finished while the world keeps existing behind it. Dismiss with
 * Enter, Esc, the button — or just keep riding; nothing pauses.
 */
export class ResultOverlay {
  private readonly root: HTMLDivElement;
  private readonly onDismiss: () => void;
  private readonly onKey = (e: KeyboardEvent): void => {
    if (!this.visible) return;
    if (e.code === 'Enter' || e.code === 'Escape') {
      e.preventDefault();
      this.hide();
      this.onDismiss();
    }
  };

  constructor(parent: HTMLElement, onDismiss: () => void = () => {}) {
    this.onDismiss = onDismiss;
    this.root = document.createElement('div');
    this.root.className = 'result-overlay';
    this.root.style.display = 'none';
    parent.appendChild(this.root);
    window.addEventListener('keydown', this.onKey);
  }

  get visible(): boolean {
    return this.root.style.display !== 'none';
  }

  show(run: CompletedRun, result?: RunResult): void {
    const s = run.stats;
    const carvePct = s.timeSec > 0 ? Math.round((s.cleanCarveSec / s.timeSec) * 100) : 0;
    const title = result?.piste ? escapeHtml(result.piste.name) : `RUN COMPLETE · #${run.index}`;
    const medal = result?.medal ? MEDAL_LABEL[result.medal] : result?.piste ? 'NO MEDAL' : '';
    const best =
      result?.bestSec != null
        ? `${result.newRecord ? '★ NEW RECORD · ' : 'Best '}${formatRunTime(result.bestSec)}`
        : '';
    this.root.innerHTML = `
      <div class="result-panel">
        <h2>${title}</h2>
        ${
          result?.piste
            ? `<div class="result-hero">
                 <div class="result-time">${formatRunTime(s.timeSec)}</div>
                 <div class="result-medal medal-${result.medal ?? 'none'}">${medal}</div>
                 <div class="result-best">${best}</div>
                 <div class="result-score">Run score <strong>+${result.runScore.toLocaleString('en-US')}</strong></div>
               </div>`
            : ''
        }
        <div class="result-grid">
          <div class="result-item"><span class="result-label">Time</span><span class="result-value">${formatRunTime(s.timeSec)}</span></div>
          <div class="result-item"><span class="result-label">Distance</span><span class="result-value">${formatKm(s.distanceM)}</span></div>
          <div class="result-item"><span class="result-label">Vertical</span><span class="result-value">${Math.round(s.verticalDropM)} m</span></div>
          <div class="result-item"><span class="result-label">Max Speed</span><span class="result-value">${(s.maxSpeedMs * 3.6).toFixed(0)} km/h</span></div>
          <div class="result-item"><span class="result-label">Avg Speed</span><span class="result-value">${(s.avgSpeedMs * 3.6).toFixed(0)} km/h</span></div>
          <div class="result-item"><span class="result-label">Clean Carve</span><span class="result-value">${carvePct}%</span></div>
          <div class="result-item"><span class="result-label">Air Time</span><span class="result-value">${s.airtimeSec.toFixed(1)} s</span></div>
          <div class="result-item"><span class="result-label">Falls</span><span class="result-value">${s.falls}</span></div>
        </div>
        <div class="result-route">
          <span class="result-label">ROUTE</span>
          <span class="result-route-chain">${escapeHtml(run.routeDescription)}</span>
        </div>
        <button class="result-close" type="button">Keep riding (Enter)</button>
      </div>
    `;
    this.root.querySelector('.result-close')?.addEventListener('click', () => {
      this.hide();
      this.onDismiss();
    });
    this.root.style.display = 'flex';
  }

  hide(): void {
    this.root.style.display = 'none';
  }

  dispose(): void {
    window.removeEventListener('keydown', this.onKey);
    this.root.remove();
  }
}

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);
}

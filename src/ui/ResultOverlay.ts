import { icon } from './icons';
import { ModalOverlay } from './ModalOverlay';
import type { CompletedRun } from '../simulation/runs/RunSystem';
import type { RunResult } from '../simulation/game/GameSession';
import { formatKm, formatRunTime } from '../simulation/format';
import { escapeHtml } from './escapeHtml';
import { stampMark } from './notebookView';

const MEDAL_LABEL = { gold: 'OURO', silver: 'PRATA', bronze: 'BRONZE' } as const;

/**
 * Non-blocking run result (P7 §13): freezes and shows the stats of the run
 * that just finished while the world keeps existing behind it. Dismiss with
 * Enter, Esc, the button — or just keep riding; nothing pauses. The
 * auto-shown card is a passive announcement (`open(false)`: no focus, no
 * navigation); `showLast` raises the detailed one as a real modal — focus
 * is captured and restored by ModalOverlay.
 */
export class ResultOverlay extends ModalOverlay {
  private last: { run: CompletedRun; result?: RunResult } | null = null;
  private readonly onDismiss: () => void;
  private autoHide = 0;
  private readonly onKey = (e: KeyboardEvent): void => {
    if (!this.visible) return;
    if (e.code === 'Enter' || e.code === 'Escape') {
      e.preventDefault();
      this.dismiss();
    }
  };

  constructor(
    parent: HTMLElement,
    onDismiss: () => void = () => {},
    /** "Back to the start" of the piste just raced (absent = no button). */
    private readonly onRetry?: () => void,
    /** Opened / closed — the app's modal owner consumes this. */
    onChange?: (open: boolean) => void,
  ) {
    super(parent, { className: 'result-overlay', ariaLabel: 'Resultado da descida', onChange });
    this.onDismiss = onDismiss;
    window.addEventListener('keydown', this.onKey);
  }

  get hasLast(): boolean {
    return this.last !== null;
  }

  showLast(): void {
    if (this.last) this.show(this.last.run, this.last.result, true);
  }

  show(run: CompletedRun, result?: RunResult, detailed = false): void {
    this.last = { run, result };
    this.root.classList.toggle('is-detailed', detailed);
    this.root.setAttribute('role', detailed ? 'dialog' : 'status');
    this.root.setAttribute('aria-label', 'Resultado da descida');
    if (detailed) this.root.setAttribute('aria-modal', 'true');
    else this.root.removeAttribute('aria-modal');
    const s = run.stats;
    const carvePct = s.timeSec > 0 ? Math.round((s.cleanCarveSec / s.timeSec) * 100) : 0;
    const title = result?.piste ? escapeHtml(result.piste.name) : `RUN COMPLETE · #${run.index}`;
    const medal = result?.medal ? MEDAL_LABEL[result.medal] : result?.piste ? 'SEM MEDALHA' : '';
    const best =
      result?.bestSec != null
        ? `${result.newRecord ? 'NOVO RECORDE · ' : 'Recorde '}${formatRunTime(result.bestSec)}`
        : '';
    const notebook = result?.notebook;
    const news = notebook
      ? [
          ...notebook.earned.map(
            (stamp) =>
              `<p class="is-new">${stampMark(stamp)}Carimbo · ${escapeHtml(stamp.label)}</p>`,
          ),
          ...notebook.jackets.map(
            (jacket) => `<p class="is-new">Jaqueta nova · ${escapeHtml(jacket.name)}</p>`,
          ),
          notebook.titleChanged
            ? `<p class="is-new">Novo título · ${escapeHtml(notebook.title)}</p>`
            : '',
          notebook.next
            ? `<p class="is-next">${stampMark(notebook.next)}${escapeHtml(`${notebook.next.label}: ${notebook.next.hint}`)}</p>`
            : '<p class="is-next">Pista completa no caderno</p>',
        ].join('')
      : '';
    this.root.innerHTML = `
      <div class="result-panel">
        <h2>${title}</h2>
        ${
          result?.piste
            ? `<div class="result-hero">
                 <div class="result-time">${formatRunTime(s.timeSec)}</div>
                 <div class="result-medal medal-${result.medal ?? 'none'}">${result.medal ? icon('medal') : ''}${medal}</div>
                 <div class="result-best">${best}</div>
                 <div class="result-score">Pontos na descida <strong>+${result.runScore.toLocaleString('en-US')}</strong></div>
               </div>`
            : ''
        }
        ${news ? `<div class="result-stamps">${news}</div>` : ''}
        <div class="result-grid" ${detailed ? '' : 'hidden'}>
          <div class="result-item"><span class="result-label">Tempo</span><span class="result-value">${formatRunTime(s.timeSec)}</span></div>
          <div class="result-item"><span class="result-label">Distância</span><span class="result-value">${formatKm(s.distanceM)}</span></div>
          <div class="result-item"><span class="result-label">Desnível</span><span class="result-value">${Math.round(s.verticalDropM)} m</span></div>
          <div class="result-item"><span class="result-label">Vel. máx.</span><span class="result-value">${(s.maxSpeedMs * 3.6).toFixed(0)} km/h</span></div>
          <div class="result-item"><span class="result-label">Vel. média</span><span class="result-value">${(s.avgSpeedMs * 3.6).toFixed(0)} km/h</span></div>
          <div class="result-item"><span class="result-label">Carving limpo</span><span class="result-value">${carvePct}%</span></div>
          <div class="result-item"><span class="result-label">Tempo no ar</span><span class="result-value">${s.airtimeSec.toFixed(1)} s</span></div>
          <div class="result-item"><span class="result-label">Quedas</span><span class="result-value">${s.falls}</span></div>
        </div>
        <div class="result-route" ${detailed ? '' : 'hidden'}>
          <span class="result-label">ROTA</span>
          <span class="result-route-chain">${escapeHtml(run.routeDescription)}</span>
        </div>
        <div class="result-actions">
          <button class="result-close" type="button">${detailed ? 'Voltar à montanha' : 'Continuar · Enter'}</button>
          ${result?.piste && this.onRetry ? '<button class="result-retry" type="button">Voltar à largada</button>' : ''}
        </div>
      </div>
    `;
    this.root.querySelector('.result-retry')?.addEventListener('click', () => {
      this.hide();
      this.onRetry?.();
    });
    this.root.querySelector('.result-close')?.addEventListener('click', () => this.dismiss());
    // Detailed is a real modal (focus capture + navigation); the auto-shown
    // card is a passive status that must not steal the keyboard mid-ride.
    this.open(detailed);
    // Non-blocking: the card fades on its own while you keep riding.
    window.clearTimeout(this.autoHide);
    if (!detailed) this.autoHide = window.setTimeout(() => this.hide(), 6500);
  }

  hide(): void {
    window.clearTimeout(this.autoHide);
    this.close();
  }

  /** Any user dismissal (key, button, gamepad back): hide, then report. */
  private dismiss(): void {
    this.hide();
    this.onDismiss();
  }

  /** MenuNavigation back-out (Esc / gamepad B on the detailed card). */
  protected override back(): void {
    this.dismiss();
  }

  override dispose(): void {
    window.clearTimeout(this.autoHide);
    window.removeEventListener('keydown', this.onKey);
    super.dispose();
  }
}

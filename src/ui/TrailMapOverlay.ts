/**
 * Full-screen trail map (M): the resort's printed map drawn from the live
 * world, the rider's position, and a legend with each run's length,
 * average pitch, best time and medal, plus the lifts. Pure DOM view; the
 * map canvas and the legend data come from the app layer.
 */

export type LegendBadge = 'green' | 'blue' | 'red' | 'black' | 'orange';

export interface TrailMapLegend {
  pistes: Array<{
    name: string;
    badge: LegendBadge;
    lengthKm: number;
    avgDeg: number;
    best: string | null;
    medal: 'gold' | 'silver' | 'bronze' | null;
  }>;
  lifts: Array<{ name: string; lengthM: number; rideMin: number }>;
  score: number;
  flakes: string;
}

export interface TrailMapSource {
  canvas: HTMLCanvasElement;
  toPixel(x: number, z: number): { x: number; y: number };
}

const MEDAL = { gold: '🥇', silver: '🥈', bronze: '🥉' } as const;

export class TrailMapOverlay {
  private readonly root: HTMLDivElement;
  private readonly mapBox: HTMLDivElement;
  private readonly marker: HTMLDivElement;
  private readonly legendEl: HTMLDivElement;
  private source: TrailMapSource | null = null;
  private open = false;
  private readonly onKey = (e: KeyboardEvent): void => {
    if (e.code === 'KeyM' && !e.repeat) {
      e.preventDefault();
      this.toggle();
    } else if (e.code === 'Escape' && this.open) {
      this.toggle();
    }
  };

  constructor(
    parent: HTMLElement,
    private readonly getSource: () => TrailMapSource | null,
    private readonly getLegend: () => TrailMapLegend,
  ) {
    this.root = document.createElement('div');
    this.root.className = 'trailmap';
    this.root.style.display = 'none';
    this.mapBox = document.createElement('div');
    this.mapBox.className = 'trailmap-map';
    this.marker = document.createElement('div');
    this.marker.className = 'trailmap-marker';
    this.legendEl = document.createElement('div');
    this.legendEl.className = 'trailmap-legend';
    const card = document.createElement('div');
    card.className = 'trailmap-card';
    card.append(this.mapBox, this.legendEl);
    this.root.append(card);
    parent.appendChild(this.root);
    window.addEventListener('keydown', this.onKey);
  }

  get isOpen(): boolean {
    return this.open;
  }

  toggle(): void {
    this.open = !this.open;
    if (this.open && !this.source) {
      this.source = this.getSource();
      if (this.source) {
        this.source.canvas.className = 'trailmap-canvas';
        this.mapBox.append(this.source.canvas, this.marker);
      }
    }
    if (this.open) this.renderLegend();
    this.root.style.display = this.open ? 'flex' : 'none';
  }

  /** Per-frame: rider marker (cheap — only while open). */
  update(x: number, z: number, heading: number): void {
    if (!this.open || !this.source) return;
    const p = this.source.toPixel(x, z);
    const c = this.source.canvas;
    this.marker.style.left = `${(p.x / c.width) * 100}%`;
    this.marker.style.top = `${(p.y / c.height) * 100}%`;
    this.marker.style.transform = `translate(-50%, -50%) rotate(${heading}rad)`;
  }

  dispose(): void {
    window.removeEventListener('keydown', this.onKey);
    this.root.remove();
  }

  private renderLegend(): void {
    const legend = this.getLegend();
    const rows = legend.pistes
      .map(
        (p) => `<div class="tm-row">
          <span class="ghud-badge badge-${p.badge}"></span>
          <span class="tm-name">${escapeHtml(p.name)}</span>
          <span class="tm-meta">${p.lengthKm.toFixed(1)} km · ${Math.round(p.avgDeg)}°</span>
          <span class="tm-best">${p.best ? `${p.medal ? MEDAL[p.medal] + ' ' : ''}${p.best}` : '—'}</span>
        </div>`,
      )
      .join('');
    const lifts = legend.lifts
      .map(
        (l) => `<div class="tm-row tm-lift">
          <span class="tm-lift-icon">⛷</span>
          <span class="tm-name">${escapeHtml(l.name)}</span>
          <span class="tm-meta">${Math.round(l.lengthM).toLocaleString('en-US')} m · ~${l.rideMin.toFixed(1)} min</span>
        </div>`,
      )
      .join('');
    this.legendEl.innerHTML = `
      <div class="tm-title">MAPA DE PISTAS</div>
      <div class="tm-sub">PINEPEAK MOUNTAIN RESORT</div>
      <div class="tm-section">Pistas · melhor tempo</div>
      ${rows}
      <div class="tm-section">Teleféricos</div>
      ${lifts}
      <div class="tm-foot">Pontos <strong>${legend.score.toLocaleString('en-US')}</strong> · ${legend.flakes}</div>
      <div class="tm-hint">M ou Esc para fechar</div>`;
  }
}

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);
}

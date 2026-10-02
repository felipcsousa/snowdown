/**
 * Full-screen trail map (M): the resort's printed map drawn from the live
 * world, the rider's position, and a legend with each run's length,
 * average pitch, best time and medal, plus the lifts. Pure DOM view; the
 * map canvas and the legend data come from the app layer.
 */

import { isTouchDevice } from '../render/quality';
import { icon } from './icons';
import { MenuNavigation } from './MenuNavigation';
import { escapeHtml } from './escapeHtml';
import { stampRow } from './notebookView';
import type { StampStatus } from '../simulation/game/Notebook';

export type LegendBadge = 'green' | 'blue' | 'red' | 'black' | 'orange';

export interface TrailMapLegend {
  pistes: Array<{
    name: string;
    access?: string;
    targets?: string;
    start?: { x: number; z: number };
    badge: LegendBadge;
    lengthKm: number;
    avgDeg: number;
    best: string | null;
    medal: 'gold' | 'silver' | 'bronze' | null;
    /** Notebook stamps of the piste (earned or not). */
    stamps?: StampStatus[];
  }>;
  lifts: Array<{ name: string; lengthM: number; rideMin: number }>;
  score: number;
  flakes: string;
  /** Title and stamp count ("Aprendiz · 4/20 carimbos"). */
  notebook?: string;
}

export interface TrailMapSource {
  canvas: HTMLCanvasElement;
  toPixel(x: number, z: number): { x: number; y: number };
}

const MEDAL = { gold: icon('medal'), silver: icon('medal'), bronze: icon('medal') } as const;

export class TrailMapOverlay {
  private readonly root: HTMLDivElement;
  private readonly mapBox: HTMLDivElement;
  private readonly marker: HTMLDivElement;
  private riderX = 0;
  private riderZ = 0;
  private riderHeading = 0;
  private readonly legendEl: HTMLDivElement;
  private source: TrailMapSource | null = null;
  private open = false;
  private selected = -1;
  private navigation: MenuNavigation | null = null;
  private previousFocus: HTMLElement | null = null;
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
    private readonly onChange?: (open: boolean) => void,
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
    const close = document.createElement('button');
    close.className = 'map-close';
    close.textContent = isTouchDevice() ? 'Fechar mapa' : 'Fechar mapa · Esc';
    close.addEventListener('click', () => this.toggle());
    card.append(this.mapBox, this.legendEl, close);
    this.root.setAttribute('role', 'dialog');
    this.root.setAttribute('aria-modal', 'true');
    this.root.setAttribute('aria-label', 'Mapa da montanha');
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
        this.mapBox.style.setProperty(
          '--map-ratio',
          String(this.source.canvas.width / this.source.canvas.height),
        );
        this.source.canvas.className = 'trailmap-canvas';
        this.mapBox.append(this.source.canvas, this.marker);
      }
    }
    if (this.open) {
      this.renderLegend();
      this.placeMarker();
    }
    this.root.style.display = this.open ? 'flex' : 'none';
    if (this.open) {
      this.previousFocus = document.activeElement as HTMLElement;
      this.navigation = new MenuNavigation(this.root, () => this.toggle());
    } else {
      this.navigation?.dispose();
      this.navigation = null;
      this.previousFocus?.focus();
    }
    this.onChange?.(this.open);
  }

  /** Per-frame: where the rider is (plain fields — no per-frame object).
   *  The map pauses the game while open, so the pose is remembered and the
   *  marker placed when the map opens. */
  update(x: number, z: number, heading: number): void {
    this.riderX = x;
    this.riderZ = z;
    this.riderHeading = heading;
    if (this.open) this.placeMarker();
  }

  private placeMarker(): void {
    if (!this.source) return;
    const p = this.source.toPixel(this.riderX, this.riderZ);
    const c = this.source.canvas;
    this.marker.style.left = `${(p.x / c.width) * 100}%`;
    this.marker.style.top = `${(p.y / c.height) * 100}%`;
    this.marker.style.transform = `translate(-50%, -50%) rotate(${this.riderHeading}rad)`;
  }

  dispose(): void {
    this.navigation?.dispose();
    window.removeEventListener('keydown', this.onKey);
    this.root.remove();
  }

  private renderLegend(): void {
    const legend = this.getLegend();
    const rows = legend.pistes
      .map(
        (
          p,
          index,
        ) => `<button type="button" class="tm-row tm-piste ${this.selected === index ? 'is-selected' : ''}" data-piste="${index}" aria-pressed="${this.selected === index}">
          <span class="ghud-badge badge-${p.badge}"></span>
          <span class="tm-name">${escapeHtml(p.name)}</span>
          <span class="tm-meta">${p.lengthKm.toFixed(1)} km · ${Math.round(p.avgDeg)}°</span>
          <span class="tm-best">${p.best ? `${p.medal ? MEDAL[p.medal] + ' ' : ''}${p.best}` : 'Sem recorde'}</span>
          ${p.stamps ? `<span class="tm-stamps">${stampRow(p.stamps)}</span>` : ''}
        </button>`,
      )
      .join('');
    const lifts = legend.lifts
      .map(
        (l) => `<div class="tm-row tm-lift">
          <span class="tm-lift-icon">${icon('lift')}</span>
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
      <div class="tm-selection" aria-live="polite">${
        this.selected >= 0 && legend.pistes[this.selected]
          ? `<strong>${escapeHtml(legend.pistes[this.selected]!.name)}</strong><p>${escapeHtml(legend.pistes[this.selected]!.access ?? '')}</p><p>${escapeHtml(legend.pistes[this.selected]!.targets ?? '')}</p>${(
              legend.pistes[this.selected]!.stamps ?? []
            )
              .filter((stamp) => !stamp.earned)
              .map((stamp) => `<p>${escapeHtml(`${stamp.label}: ${stamp.hint}`)}</p>`)
              .join('')}`
          : 'Escolha uma pista para ver os alvos e o lift mais próximo.'
      }</div>
      <div class="tm-section">Teleféricos</div>
      ${lifts}
      <div class="tm-foot">Pontos <strong>${legend.score.toLocaleString('en-US')}</strong> · ${icon('flake')} ${escapeHtml(legend.flakes.replace('❄ ', ''))}${legend.notebook ? ` · ${escapeHtml(legend.notebook)}` : ''}</div>
      <div class="tm-hint">M ou Esc para fechar</div>`;
    this.legendEl.querySelectorAll<HTMLButtonElement>('[data-piste]').forEach((button) =>
      button.addEventListener('click', () => {
        this.selected = Number(button.dataset.piste);
        this.renderLegend();
        this.legendEl.querySelector<HTMLButtonElement>(`[data-piste="${this.selected}"]`)?.focus();
        const start = legend.pistes[this.selected]?.start;
        if (start && this.source) {
          const pixel = this.source.toPixel(start.x, start.z);
          const marker =
            this.mapBox.querySelector<HTMLElement>('.trailmap-destination') ??
            document.createElement('div');
          marker.className = 'trailmap-destination';
          marker.setAttribute('aria-label', 'Largada selecionada');
          marker.style.left = `${(pixel.x / this.source.canvas.width) * 100}%`;
          marker.style.top = `${(pixel.y / this.source.canvas.height) * 100}%`;
          this.mapBox.append(marker);
        }
      }),
    );
  }
}

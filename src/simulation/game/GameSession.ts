import type { CompletedRun } from '../runs/RunSystem';
import type { TrickLanding } from '../systems/TrickSystem';
import type { PlayerState } from '../state/PlayerState';
import type { Vec3 } from '../state/Vec3';

/**
 * Game layer on top of the ride (scoring, combos, pickups, medals, records).
 * Pure and deterministic: fed the simulation's outputs after each frame,
 * emits toasts for the HUD. No DOM, no storage — records are injected so
 * the app can persist them (localStorage) and tests can pin them.
 */

export type Medal = 'gold' | 'silver' | 'bronze' | null;

export interface PisteInfo {
  id: string;
  name: string;
  startRegionId: string;
  /** Medal targets (s): gold / silver / bronze. */
  medals: readonly [number, number, number];
}

export interface TokenInfo {
  id: number;
  position: Vec3;
  air: boolean;
}

export type ToastTone = 'trick' | 'pickup' | 'medal' | 'fail' | 'info';

export interface Toast {
  id: number;
  title: string;
  detail: string;
  tone: ToastTone;
}

export interface RunResult {
  run: CompletedRun;
  piste: PisteInfo | null;
  medal: Medal;
  bestSec: number | null;
  newRecord: boolean;
  runScore: number;
}

export interface RecordStore {
  best(pisteId: string): number | null;
  save(pisteId: string, timeSec: number): void;
}

export const TOKEN_RADIUS_M = 2.6;
const TOKEN_POINTS = 100;
const AIR_TOKEN_POINTS = 250;
/** A new clean trick within this window keeps the combo alive (s). */
const COMBO_WINDOW_SEC = 7;
const MAX_COMBO = 5;

const MEDAL_NAME = { gold: 'ouro', silver: 'prata', bronze: 'bronze' } as const;

export function medalFor(timeSec: number, targets: readonly [number, number, number]): Medal {
  if (timeSec <= targets[0]) return 'gold';
  if (timeSec <= targets[1]) return 'silver';
  if (timeSec <= targets[2]) return 'bronze';
  return null;
}

const SPIN_POINTS: Record<number, number> = { 360: 500, 720: 1200, 1080: 2200, 1440: 3500 };

export function trickName(landing: TrickLanding): string {
  const parts: string[] = [];
  if (landing.spinDeg > 0) parts.push(`${landing.spinDeg}`);
  if (landing.grabSec >= 0.3) parts.push(landing.spinDeg > 0 ? 'Indy' : 'Indy Grab');
  if (parts.length === 0) return landing.airtimeSec >= 1.4 ? 'Big Air' : 'Air';
  return parts.join(' ');
}

export function trickPoints(landing: TrickLanding): number {
  let points = Math.round(landing.airtimeSec * 120);
  if (landing.spinDeg > 0)
    points += SPIN_POINTS[landing.spinDeg] ?? 3500 + (landing.spinDeg - 1440) * 3;
  if (landing.grabSec >= 0.3) points += 250 + Math.round(landing.grabSec * 200);
  return points;
}

export class GameSession {
  score = 0;
  combo = 1;
  readonly collected = new Set<number>();
  readonly toasts: Toast[] = [];
  readonly results: RunResult[] = [];
  private toastSeq = 0;
  private comboTimer = 0;
  private runScoreStart = 0;
  private lastCondition: PlayerState['condition'] = 'RIDING';

  constructor(
    private readonly pistes: readonly PisteInfo[],
    private readonly tokens: readonly TokenInfo[],
    private readonly records: RecordStore,
  ) {}

  get tokenTotal(): number {
    return this.tokens.length;
  }

  /** Per-frame update after the simulation stepped. */
  update(player: Readonly<PlayerState>, dtSec: number, riding: boolean): void {
    if (this.comboTimer > 0) {
      this.comboTimer -= dtSec;
      if (this.comboTimer <= 0) this.combo = 1;
    }
    if (riding) this.collect(player.position);
    if (player.condition === 'FALLEN' && this.lastCondition !== 'FALLEN') {
      if (this.combo > 1) this.toast('Combo perdido', `x${this.combo}`, 'fail');
      this.combo = 1;
      this.comboTimer = 0;
    }
    this.lastCondition = player.condition;
  }

  onTrickLanding(landing: TrickLanding): void {
    if (!landing.clean) {
      this.toast('Caiu!', `${trickName(landing)} girou demais`, 'fail');
      this.combo = 1;
      this.comboTimer = 0;
      return;
    }
    if (landing.airtimeSec < 0.6 && landing.spinDeg === 0 && landing.grabSec < 0.3) return;
    const base = trickPoints(landing);
    const points = base * this.combo;
    this.score += points;
    this.toast(
      trickName(landing),
      `+${points}${this.combo > 1 ? `  ·  x${this.combo}` : ''}`,
      'trick',
    );
    this.combo = Math.min(MAX_COMBO, this.combo + 1);
    this.comboTimer = COMBO_WINDOW_SEC;
  }

  onRunStarted(startRegionId: string): void {
    this.runScoreStart = this.score;
    const piste = this.pisteByStart(startRegionId);
    if (piste) this.toast(piste.name, `Ouro em ${formatSec(piste.medals[0])} · Vai!`, 'info');
  }

  onRunFinished(run: CompletedRun): RunResult {
    const piste = this.pisteByStart(run.startRegionId);
    const time = run.stats.timeSec;
    const medal = piste ? medalFor(time, piste.medals) : null;
    const previous = piste ? this.records.best(piste.id) : null;
    const newRecord = piste !== null && (previous === null || time < previous);
    if (piste && newRecord) this.records.save(piste.id, time);
    const medalBonus =
      medal === 'gold' ? 1500 : medal === 'silver' ? 800 : medal === 'bronze' ? 400 : 0;
    this.score += medalBonus;
    const result: RunResult = {
      run,
      piste,
      medal,
      bestSec: piste ? this.records.best(piste.id) : null,
      newRecord,
      runScore: this.score - this.runScoreStart,
    };
    this.results.push(result);
    if (medal) {
      this.toast(
        `Medalha de ${MEDAL_NAME[medal]}!`,
        `${formatSec(time)}  ·  +${medalBonus}`,
        'medal',
      );
    } else {
      this.toast('Descida completa', formatSec(time), 'info');
    }
    return result;
  }

  pisteByStart(startRegionId: string): PisteInfo | null {
    return this.pistes.find((p) => p.startRegionId === startRegionId) ?? null;
  }

  private collect(position: Vec3): void {
    const r2 = TOKEN_RADIUS_M * TOKEN_RADIUS_M;
    for (const token of this.tokens) {
      if (this.collected.has(token.id)) continue;
      const dx = token.position.x - position.x;
      const dy = token.position.y - position.y;
      const dz = token.position.z - position.z;
      if (dx * dx + dy * dy + dz * dz > r2) continue;
      this.collected.add(token.id);
      const points = (token.air ? AIR_TOKEN_POINTS : TOKEN_POINTS) * this.combo;
      this.score += points;
      this.toast(token.air ? 'Floco dourado' : 'Floco', `+${points}`, 'pickup');
    }
  }

  private toast(title: string, detail: string, tone: ToastTone): void {
    this.toasts.push({ id: ++this.toastSeq, title, detail, tone });
  }
}

export function formatSec(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec - m * 60;
  return `${m}:${s.toFixed(1).padStart(4, '0')}`;
}

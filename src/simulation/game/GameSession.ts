import type { CompletedRun } from '../runs/RunSystem';
import type { TrickLanding } from '../systems/TrickSystem';
import type { PlayerState } from '../state/PlayerState';
import type { Vec3 } from '../state/Vec3';
import { formatSec } from '../format';
import { medalFor, type Medal, type PisteInfo, type RecordStore } from './runFacts';
import type { NotebookRunOutcome } from './Notebook';

/**
 * Game layer on top of the ride (scoring, combos, pickups, medals, records).
 * Pure and deterministic: fed the simulation's outputs after each frame,
 * emits toasts for the HUD. No DOM, no storage — records are injected so
 * the app can persist them (localStorage) and tests can pin them. The run
 * vocabulary (medals, piste info, record store) lives in runFacts and is
 * re-exported here for the session's own consumers.
 */

export { medalFor } from './runFacts';
export type { Medal, PisteInfo, RecordStore } from './runFacts';

export interface TokenInfo {
  id: number;
  position: Vec3;
  air: boolean;
  /** Piste whose line the snowflake sits on (notebook's flakes stamp). */
  pisteId?: string;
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
  /**
   * Best time on the piste BEFORE this run (null = none), read before the
   * new record is saved. The day's 'record' event judges the run against
   * it, so it travels with the result — a reorder of the app's handling
   * can never read the run's own time as "the previous best".
   */
  previousBestSec: number | null;
  runScore: number;
  /** Points from tricks landed during the run (no pickups, no medal bonus). */
  trickScore: number;
  /** Stamps, jackets and next goal — set by the app when a notebook exists. */
  notebook?: NotebookRunOutcome;
}

export const TOKEN_RADIUS_M = 2.6;
const TOKEN_POINTS = 100;
const AIR_TOKEN_POINTS = 250;
/** A new clean trick within this window keeps the combo alive (s). */
const COMBO_WINDOW_SEC = 7;
const MAX_COMBO = 5;

const MEDAL_NAME = { gold: 'ouro', silver: 'prata', bronze: 'bronze' } as const;

const SPIN_POINTS: Record<number, number> = { 360: 500, 720: 1200, 1080: 2200, 1440: 3500 };

const GRAB_NAME: Record<Exclude<TrickLanding['grab'], 'none'>, string> = {
  indy: 'Indy',
  nose: 'Nose Grab',
  tail: 'Tail Grab',
  method: 'Method',
};
/** Grab difficulty (base points before hold time). */
const GRAB_POINTS: Record<Exclude<TrickLanding['grab'], 'none'>, number> = {
  indy: 250,
  nose: 320,
  tail: 320,
  method: 450,
};
/** Per completed flip (backflips and frontflips score the same). */
const FLIP_POINTS = 1800;
/** A perfect (square) landing multiplies the trick. */
export const PERFECT_MULTIPLIER = 1.5;
const MIN_GRAB_SEC = 0.3;

/** The rider's front foot (presentation setting, needed to name FS/BS). */
export type RiderStance = 'regular' | 'goofy';

/**
 * Frontside / backside from the spin's sense. A regular rider riding forward
 * turns clockwise from above (trickSpinRad > 0) backside; goofy mirrors it,
 * and taking off switch flips it again.
 */
export function spinSide(landing: TrickLanding, stance: RiderStance): 'FS' | 'BS' | null {
  if (landing.spinSign === 0 || landing.spinDeg === 0) return null;
  let backside = landing.spinSign > 0;
  if (stance === 'goofy') backside = !backside;
  if (landing.switchIn) backside = !backside;
  return backside ? 'BS' : 'FS';
}

const JIB_NAME: Record<Exclude<TrickLanding['jibStyle'], 'none'>, string> = {
  '50-50': '50-50',
  boardslide: 'Boardslide',
  'nose-press': 'Nose Press',
  'tail-press': 'Tail Press',
};
const JIB_STYLE_MULT: Record<Exclude<TrickLanding['jibStyle'], 'none'>, number> = {
  '50-50': 1,
  boardslide: 1.3,
  'nose-press': 1.2,
  'tail-press': 1.2,
};

export function trickName(landing: TrickLanding, stance: RiderStance = 'regular'): string {
  if (landing.slideSec > 0) {
    const style = landing.jibStyle === 'none' ? 'boardslide' : landing.jibStyle;
    return JIB_NAME[style] + (landing.notes.includes('pop out') ? ' Pop Out' : '');
  }
  const parts: string[] = [];
  if (landing.switchIn) parts.push('Switch');
  const flips = Math.abs(landing.flipDeg) / 360;
  if (flips > 0) {
    const kind = landing.flipDeg > 0 ? 'Backflip' : 'Frontflip';
    parts.push(flips > 1 ? `Double ${kind}` : kind);
  }
  const side = spinSide(landing, stance);
  if (landing.spinDeg > 0) parts.push(side ? `${side} ${landing.spinDeg}` : `${landing.spinDeg}`);
  const grabbed = landing.grabSec >= MIN_GRAB_SEC && landing.grab !== 'none';
  if (grabbed) parts.push(GRAB_NAME[landing.grab as Exclude<TrickLanding['grab'], 'none'>]);
  if (parts.length === 0 || (parts.length === 1 && landing.switchIn)) {
    parts.push(landing.airtimeSec >= 1.4 ? 'Big Air' : 'Air');
  }
  return parts.join(' ');
}

/** The grade as a word in front of the name ('' for a plain clean one). */
export function gradeWord(landing: TrickLanding): string {
  return landing.grade === 'stomped' ? 'Stomped' : landing.grade === 'sketchy' ? 'Sketchy' : '';
}

/** Context multiplier: harder to do → worth more (P20). */
export function contextMultiplier(landing: TrickLanding): number {
  let k = 1;
  if (landing.switchIn) k *= 1.25;
  if (landing.kickerSize === 'L') k *= 1.2;
  else if (landing.kickerSize === 'M') k *= 1.1;
  if (landing.lipPop) k *= 1.1;
  return k;
}

/** Quality multiplier: stomped pays, sketchy halves. */
export function qualityMultiplier(landing: TrickLanding): number {
  if (landing.grade === 'stomped') return PERFECT_MULTIPLIER;
  if (landing.grade === 'sketchy') return 0.5;
  return 0.8 + 0.4 * landing.quality;
}

export function trickPoints(landing: TrickLanding): number {
  if (landing.slideSec > 0) {
    const style = landing.jibStyle === 'none' ? 'boardslide' : landing.jibStyle;
    const base = (200 + landing.slideSec * 600) * JIB_STYLE_MULT[style];
    return Math.round(base * qualityMultiplier(landing));
  }
  let points = Math.round(landing.airtimeSec * 120 + landing.amplitudeM * 60);
  if (landing.spinDeg > 0)
    points += SPIN_POINTS[landing.spinDeg] ?? 3500 + (landing.spinDeg - 1440) * 3;
  points += (Math.abs(landing.flipDeg) / 360) * FLIP_POINTS;
  if (landing.grabSec >= MIN_GRAB_SEC && landing.grab !== 'none') {
    const grab = GRAB_POINTS[landing.grab] + landing.grabSec * 200;
    points += Math.round(grab * (0.5 + landing.grabQuality));
  }
  return Math.round(points * contextMultiplier(landing) * qualityMultiplier(landing));
}

/** Recent tricks remembered for the repetition penalty. */
const VARIETY_MEMORY = 8;
/** Each repeat of the same trick in memory pays this much less. */
const REPEAT_DECAY = 0.6;

export class GameSession {
  score = 0;
  combo = 1;
  readonly collected = new Set<number>();
  readonly toasts: Toast[] = [];
  readonly results: RunResult[] = [];
  /** Snowflakes picked up since the last drain (the notebook reads them). */
  readonly pickups: TokenInfo[] = [];
  private toastSeq = 0;
  private comboTimer = 0;
  private runScoreStart = 0;
  private runTrickScore = 0;
  private lastCondition: PlayerState['condition'] = 'RIDING';
  private stance: RiderStance = 'regular';
  /** Recent trick keys (name + feature) for variety. */
  private readonly recent: string[] = [];

  constructor(
    private readonly pistes: readonly PisteInfo[],
    private readonly tokens: readonly TokenInfo[],
    private readonly records: RecordStore,
  ) {}

  /** Front foot, for FS/BS naming. */
  setStance(stance: RiderStance): void {
    this.stance = stance;
  }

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
    const name = trickName(landing, this.stance);
    if (!landing.clean) {
      const why = landing.notes.length > 0 ? landing.notes.join(' · ') : 'girou demais';
      this.toast('Caiu!', `${name} · ${why}`, 'fail');
      this.combo = 1;
      this.comboTimer = 0;
      return;
    }
    if (
      landing.slideSec === 0 &&
      landing.airtimeSec < 0.6 &&
      landing.spinDeg === 0 &&
      landing.flipDeg === 0 &&
      landing.grabSec < MIN_GRAB_SEC
    ) {
      return;
    }
    // Variety: the same trick on the same feature pays less every repeat.
    const key = `${name}@${landing.featureId ?? '-'}`;
    const repeats = this.recent.filter((k) => k === key).length;
    this.recent.push(key);
    if (this.recent.length > VARIETY_MEMORY) this.recent.shift();
    const variety = Math.pow(REPEAT_DECAY, repeats);
    const points = Math.round(trickPoints(landing) * variety) * this.combo;
    this.score += points;
    this.runTrickScore += points;
    const word = gradeWord(landing);
    const extras = [...landing.notes];
    if (repeats > 0) extras.push('repetido');
    this.toast(
      word ? `${word} ${name}` : name,
      [`+${points}`, this.combo > 1 ? `x${this.combo}` : '', ...extras]
        .filter(Boolean)
        .join('  ·  '),
      'trick',
    );
    if (landing.grade === 'sketchy') {
      // Landed, but the flow is gone: the combo starts over.
      this.combo = 1;
      this.comboTimer = 0;
      return;
    }
    this.combo = Math.min(MAX_COMBO, this.combo + 1);
    this.comboTimer = COMBO_WINDOW_SEC;
  }

  onRunStarted(startRegionId: string): void {
    this.runScoreStart = this.score;
    this.runTrickScore = 0;
    const piste = this.pisteByStart(startRegionId);
    if (piste) this.toast(piste.name, `Ouro em ${formatSec(piste.medals[0])} · Vai!`, 'info');
  }

  onRunFinished(run: CompletedRun): RunResult {
    const piste = this.pisteByStart(run.startRegionId);
    const time = run.stats.timeSec;
    const medal = piste ? medalFor(time, piste.medals) : null;
    // ORDER: the previous best is read here, before records.save below —
    // the day's 'record' event judges against it (RunResult.previousBestSec).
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
      previousBestSec: previous,
      runScore: this.score - this.runScoreStart,
      trickScore: this.runTrickScore,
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
      this.pickups.push(token);
      const points = (token.air ? AIR_TOKEN_POINTS : TOKEN_POINTS) * this.combo;
      this.score += points;
      this.toast(token.air ? 'Floco dourado' : 'Floco', `+${points}`, 'pickup');
    }
  }

  /** Queues a HUD toast (also the app's channel for notebook news). */
  toast(title: string, detail: string, tone: ToastTone): void {
    this.toasts.push({ id: ++this.toastSeq, title, detail, tone });
  }
}

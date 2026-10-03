import { formatPts, formatSec } from '../format';
import {
  CLEAN_SKID_MAX,
  isCleanLine,
  medalFor,
  skidShare,
  STAMP_LABEL,
  stampId,
  styleTargetFor,
  type PisteInfo,
  type RecordStore,
  type RunFacts,
  type StampKind,
} from './runFacts';
import { JACKETS, jacketUnlocked, unlockedJackets, type Jacket } from './Wardrobe';
import { heliskiGateOpen, heliskiRequirements } from './Heliski';
import type { Profile, ProfileStore } from './Profile';
import type { ClockState } from './VacationClock';
import type { TokenInfo } from './GameSession';

/**
 * The vacation notebook: every piste has four stamps to earn, each proving
 * something the rider DID (never bought, never granted by reading). Stamps
 * add up to a title, and the profile's progress opens the wardrobe. Pure and
 * deterministic like GameSession: fed finished runs and collected snowflakes,
 * persists through the injected ProfileStore. The rules it applies live in
 * their own modules (runFacts, Wardrobe, Heliski); this file owns the stamp
 * state, the titles, the suggestions and the lesson log.
 */

/** The three ways of getting better at the mountain (a stamp's colour). */
export type StampTrack = 'control' | 'style' | 'explore';

export const STAMP_KINDS: readonly StampKind[] = ['medal', 'clean', 'style', 'flakes'];

const STAMP_TRACK: Record<StampKind, StampTrack> = {
  medal: 'control',
  clean: 'control',
  style: 'style',
  flakes: 'explore',
};

export interface StampStatus {
  id: string;
  pisteId: string;
  kind: StampKind;
  track: StampTrack;
  label: string;
  earned: boolean;
  /** What is left to do — measured against the last run when there is one. */
  hint: string;
}

export interface NotebookRunOutcome {
  /** Stamps earned by this run. */
  earned: StampStatus[];
  /** Jackets this run unlocked. */
  jackets: Jacket[];
  /** The piste's next stamp to chase, with how far this run was from it. */
  next: StampStatus | null;
  /** Title after the run, and whether the run changed it. */
  title: string;
  titleChanged: boolean;
}

export class Notebook {
  private profile: Profile;
  private readonly earned: Set<string>;
  private readonly flakes: Set<number>;
  private readonly flakesByPiste = new Map<string, number[]>();
  /** Last finished run per piste: turns a stamp's hint into a distance. */
  private readonly lastRun = new Map<string, RunFacts>();
  /** Records view for GameSession (same profile, same save). */
  readonly records: RecordStore = {
    best: (pisteId) => this.profile.records[pisteId] ?? null,
    save: (pisteId, timeSec) => {
      this.profile.records[pisteId] = timeSec;
      this.persist();
    },
  };

  constructor(
    private readonly pistes: readonly PisteInfo[],
    tokens: readonly TokenInfo[],
    private readonly store: ProfileStore,
  ) {
    this.profile = store.load();
    this.earned = new Set(this.profile.stamps);
    this.flakes = new Set(this.profile.flakes);
    for (const token of tokens) {
      if (!token.pisteId) continue;
      const list = this.flakesByPiste.get(token.pisteId) ?? [];
      list.push(token.id);
      this.flakesByPiste.set(token.pisteId, list);
    }
    if (!this.jacketUnlocked(this.profile.jacket)) this.profile.jacket = JACKETS[0]!.id;
  }

  get stampCount(): number {
    return this.earned.size;
  }

  get stampTotal(): number {
    return this.pistes.length * STAMP_KINDS.length;
  }

  get title(): string {
    return titleFor(this.stampCount, this.stampTotal);
  }

  /** The next title and how many stamps away it is (null at the top). */
  get nextTitle(): { name: string; missing: number } | null {
    for (const title of TITLES) {
      const min = this.titleMin(title.min);
      if (this.stampCount < min) return { name: title.name, missing: min - this.stampCount };
    }
    return null;
  }

  /** Stamps a title asks for — never more than the notebook holds. */
  private titleMin(min: number | 'all'): number {
    return min === 'all' ? this.stampTotal : Math.min(min, this.stampTotal);
  }

  /** The four stamps of a piste, earned or not, with what is left to do. */
  pisteStamps(pisteId: string): StampStatus[] {
    return STAMP_KINDS.map((kind) => this.status(pisteId, kind));
  }

  /** Snowflakes of a piste collected at least once, out of how many. */
  flakeProgress(pisteId: string): { got: number; total: number } {
    const ids = this.flakesByPiste.get(pisteId) ?? [];
    return { got: ids.filter((id) => this.flakes.has(id)).length, total: ids.length };
  }

  /** A snowflake was picked up: returns the flakes stamp if this one earned it. */
  onFlake(token: TokenInfo): StampStatus | null {
    if (this.flakes.has(token.id)) return null;
    this.flakes.add(token.id);
    this.profile.flakes.push(token.id);
    let stamp: StampStatus | null = null;
    if (token.pisteId) {
      const { got, total } = this.flakeProgress(token.pisteId);
      if (total > 0 && got === total && this.award(stampId(token.pisteId, 'flakes'))) {
        stamp = this.status(token.pisteId, 'flakes');
      }
    }
    this.persist();
    return stamp;
  }

  /** A run finished on a known piste: stamps, jackets and the next goal. */
  onRun(facts: RunFacts): NotebookRunOutcome {
    const titleBefore = this.title;
    const jacketsBefore = new Set(this.unlockedJackets().map((j) => j.id));
    this.lastRun.set(facts.pisteId, facts);
    const piste = this.pistes.find((p) => p.id === facts.pisteId);
    const earned: StampStatus[] = [];
    if (piste) {
      const passed: Record<Exclude<StampKind, 'flakes'>, boolean> = {
        medal: medalFor(facts.timeSec, piste.medals) !== null,
        clean: isCleanLine(facts),
        style: facts.trickScore >= styleTargetFor(piste),
      };
      for (const kind of ['medal', 'clean', 'style'] as const) {
        if (passed[kind] && this.award(stampId(piste.id, kind))) {
          earned.push(this.status(piste.id, kind));
        }
      }
      if (earned.length > 0) this.persist();
    }
    const title = this.title;
    return {
      earned,
      jackets: this.unlockedJackets().filter((j) => !jacketsBefore.has(j.id)),
      next: piste ? (this.pisteStamps(piste.id).find((s) => !s.earned) ?? null) : null,
      title,
      titleChanged: title !== titleBefore,
    };
  }

  /** The vacation day's state and its save (for the VacationClock). */
  get clockState(): ClockState {
    return this.profile.clock;
  }

  readonly save = (): void => this.persist();

  /**
   * The lodge's suggestions for tomorrow: one stamp still missing per track,
   * each on a different piste while there are pistes to spread them over.
   */
  suggestions(): StampStatus[] {
    const out: StampStatus[] = [];
    const missing = this.pistes
      .flatMap((piste) => this.pisteStamps(piste.id))
      .filter((stamp) => !stamp.earned);
    for (const track of ['control', 'style', 'explore'] as const) {
      const ofTrack = missing.filter((stamp) => stamp.track === track);
      const next =
        ofTrack.find((stamp) => out.every((picked) => picked.pisteId !== stamp.pisteId)) ??
        ofTrack[0];
      if (next) out.push(next);
    }
    return out;
  }

  /** What the heliski guide asks for (the gate's list, from Heliski). */
  heliskiRequirements(): Array<{ label: string; done: boolean }> {
    return heliskiRequirements(this.profile.stamps, this.profile.lessons);
  }

  get heliskiCleared(): boolean {
    return this.profile.heliski;
  }

  /**
   * The guide checks the list: clears the rider the first time everything is
   * done. Returns the jackets that unlocked (empty when nothing changed).
   */
  checkHeliski(): Jacket[] {
    if (this.profile.heliski || !heliskiGateOpen(this.profile.stamps, this.profile.lessons)) {
      return [];
    }
    const before = new Set(this.unlockedJackets().map((j) => j.id));
    this.profile.heliski = true;
    this.persist();
    return this.unlockedJackets().filter((j) => !before.has(j.id));
  }

  /** Seed of this vacation's weather and events. */
  get seed(): number {
    return this.profile.seed;
  }

  get eventsWon(): number {
    return this.profile.eventsWon;
  }

  /** True once the event of `day` was won (one win per day). */
  eventWonOn(day: number): boolean {
    return this.profile.eventDay === day;
  }

  /** Records the day's event as won; returns the jackets it unlocked. */
  winEvent(day: number): Jacket[] {
    if (this.eventWonOn(day)) return [];
    const before = new Set(this.unlockedJackets().map((j) => j.id));
    this.profile.eventsWon += 1;
    this.profile.eventDay = day;
    this.persist();
    return this.unlockedJackets().filter((j) => !before.has(j.id));
  }

  /** Powder seconds already saved for `day` (0 when they belong to another day). */
  powderProgress(day: number): number {
    return this.profile.powderDay === day ? this.profile.powderSec : 0;
  }

  /** Keeps the powder ridden so far today (checkpoints: chair spends, wins). */
  savePowder(day: number, sec: number): void {
    this.profile.powderDay = day;
    this.profile.powderSec = sec;
    this.persist();
  }

  lessonDone(id: string): boolean {
    return this.profile.lessons.includes(id);
  }

  /** Marks a lesson as completed; false when it already was. */
  completeLesson(id: string): boolean {
    if (this.lessonDone(id)) return false;
    this.profile.lessons.push(id);
    this.persist();
    return true;
  }

  get jacket(): Jacket {
    return JACKETS.find((j) => j.id === this.profile.jacket) ?? JACKETS[0]!;
  }

  jacketUnlocked(id: string): boolean {
    return jacketUnlocked(this.profile, id, this.stampTotal);
  }

  unlockedJackets(): Jacket[] {
    return unlockedJackets(this.profile, this.stampTotal);
  }

  /** Wears an unlocked jacket; false (and nothing changes) for a locked one. */
  equip(id: string): boolean {
    if (!this.jacketUnlocked(id)) return false;
    this.profile.jacket = id;
    this.persist();
    return true;
  }

  private award(id: string): boolean {
    if (this.earned.has(id)) return false;
    this.earned.add(id);
    this.profile.stamps.push(id);
    return true;
  }

  private status(pisteId: string, kind: StampKind): StampStatus {
    const id = stampId(pisteId, kind);
    const earned = this.earned.has(id);
    return {
      id,
      pisteId,
      kind,
      track: STAMP_TRACK[kind],
      label: STAMP_LABEL[kind],
      earned,
      hint: earned ? 'Conquistado' : this.hint(pisteId, kind),
    };
  }

  private hint(pisteId: string, kind: StampKind): string {
    const piste = this.pistes.find((p) => p.id === pisteId);
    const run = this.lastRun.get(pisteId);
    if (kind === 'flakes') {
      const { got, total } = this.flakeProgress(pisteId);
      const left = total - got;
      return left === 1 ? 'Falta 1 floco' : `Faltam ${left} flocos`;
    }
    if (!piste) return '';
    if (kind === 'medal') {
      const bronze = piste.medals[2];
      return run
        ? `Bronze a ${Math.max(0, run.timeSec - bronze).toFixed(1)} s`
        : `Chegue em até ${formatSec(bronze)}`;
    }
    if (kind === 'clean') {
      const max = Math.round(CLEAN_SKID_MAX * 100);
      if (!run) return `Sem quedas e até ${max}% derrapando`;
      if (run.falls > 0) return run.falls === 1 ? 'Faltou: 1 queda' : `Faltou: ${run.falls} quedas`;
      return `Derrapou ${Math.round(skidShare(run) * 100)}% (máx. ${max}%)`;
    }
    const target = styleTargetFor(piste);
    return run
      ? `Faltam ${formatPts(Math.max(0, target - run.trickScore))} pts em manobras`
      : `${formatPts(target)} pts em manobras numa descida`;
  }

  private persist(): void {
    this.store.save(this.profile);
  }
}

/** Titles by stamps earned; the last one needs the whole notebook. */
const TITLES: ReadonlyArray<{ min: number | 'all'; name: string }> = [
  { min: 0, name: 'Turista' },
  { min: 3, name: 'Aprendiz' },
  { min: 8, name: 'Rider' },
  { min: 14, name: 'Local' },
  { min: 'all', name: 'Guia da montanha' },
];

function titleFor(stampCount: number, stampTotal: number): string {
  let name = TITLES[0]!.name;
  for (const title of TITLES) {
    const min = title.min === 'all' ? stampTotal : Math.min(title.min, stampTotal);
    if (stampTotal > 0 && stampCount >= min) name = title.name;
  }
  return name;
}

import { formatPts, formatSec } from '../format';
import { medalFor, type PisteInfo, type RecordStore, type TokenInfo } from './GameSession';
import { DEFAULT_JACKET_ID, type Profile, type ProfileStore } from './Profile';
import type { ClockState } from './VacationClock';
import { ADVANCED_LESSON_ID, lessonById } from './Lesson';

/** The piste the heliski guide judges the rider on. */
const HELISKI_PISTE_ID = 'ridge-run';

/**
 * The vacation notebook: every piste has four stamps to earn, each proving
 * something the rider DID (never bought, never granted by reading). Stamps
 * add up to a title and unlock jackets. Pure and deterministic like
 * GameSession: fed finished runs and collected snowflakes, persists through
 * the injected ProfileStore.
 */

export type StampKind = 'medal' | 'clean' | 'style' | 'flakes';
/** The three ways of getting better at the mountain (a stamp's colour). */
export type StampTrack = 'control' | 'style' | 'explore';

export const STAMP_KINDS: readonly StampKind[] = ['medal', 'clean', 'style', 'flakes'];

const STAMP_TRACK: Record<StampKind, StampTrack> = {
  medal: 'control',
  clean: 'control',
  style: 'style',
  flakes: 'explore',
};
const STAMP_LABEL: Record<StampKind, string> = {
  medal: 'Medalha',
  clean: 'Linha limpa',
  style: 'Estilo',
  flakes: 'Flocos',
};

/** A clean line: no falls and at most this share of the run spent skidding. */
export const CLEAN_SKID_MAX = 0.25;
/** Trick points in ONE run for the style stamp, when the piste sets none. */
export const DEFAULT_STYLE_TARGET = 1000;

export function stampId(pisteId: string, kind: StampKind): string {
  return `${pisteId}:${kind}`;
}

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

/** What a finished run tells the notebook. */
export interface RunFacts {
  pisteId: string;
  timeSec: number;
  falls: number;
  skidSec: number;
  /** Points from tricks landed during the run (no pickups, no medal bonus). */
  trickScore: number;
}

export interface Jacket {
  id: string;
  name: string;
  /** sRGB colour; null keeps the rider's own orange. */
  color: number | null;
  /** How to earn it, in the player's words — derived from `unlock`. */
  how: string;
  /** Stamp that unlocks it, or a stamp count ('all' = every stamp). */
  unlock:
    { stamp: string } | { count: number | 'all' } | { events: number } | { heliski: true } | null;
}

/** Piste name for prose, from its id ('lake-route' → 'Lake Route'). */
function pisteNameInProse(pisteId: string): string {
  return pisteId
    .split('-')
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ');
}

/**
 * How to earn a jacket, in the player's words — derived from the unlock
 * struct, so the sentence can never drift from what actually unlocks it.
 */
export function howToUnlock(unlock: Jacket['unlock']): string {
  if (unlock === null) return 'Sua de saída';
  if ('stamp' in unlock) {
    // A stamp id is `${pisteId}:${kind}` (stampId): the prose names both.
    const at = unlock.stamp.lastIndexOf(':');
    const kind = unlock.stamp.slice(at + 1) as StampKind;
    return `${STAMP_LABEL[kind]} na ${pisteNameInProse(unlock.stamp.slice(0, at))}`;
  }
  if ('events' in unlock) return `Vença ${unlock.events} eventos do dia`;
  if ('heliski' in unlock) return 'Seja liberado pelo guia de heliski';
  return unlock.count === 'all' ? 'Complete o caderno' : `Ganhe ${unlock.count} carimbos`;
}

/** The jackets as authored: everything but the prose, which is derived. */
type JacketData = Omit<Jacket, 'how'>;

/** No jacket repeats a crowd colour: the player stays readable in a queue. */
const JACKETS_DATA: readonly JacketData[] = [
  { id: DEFAULT_JACKET_ID, name: 'Laranja PinePeak', color: null, unlock: null },
  { id: 'limao', name: 'Verde-limão', color: 0xa6e22e, unlock: { count: 3 } },
  {
    id: 'lago',
    name: 'Turquesa do Lago',
    color: 0x19d3c5,
    unlock: { stamp: stampId('lake-route', 'clean') },
  },
  {
    id: 'park',
    name: 'Magenta do Park',
    color: 0xe0218a,
    unlock: { stamp: stampId('village-descent', 'style') },
  },
  {
    id: 'ridge',
    name: 'Carmim da Ridge',
    color: 0xc8102e,
    unlock: { stamp: stampId('ridge-run', 'medal') },
  },
  { id: 'noite', name: 'Azul-noite', color: 0x1b2a6b, unlock: { events: 3 } },
  { id: 'expedicao', name: 'Prata de Expedição', color: 0xb8c4cc, unlock: { heliski: true } },
  { id: 'guia', name: 'Branco de Guia', color: 0xf4f6fa, unlock: { count: 'all' } },
];

export const JACKETS: readonly Jacket[] = JACKETS_DATA.map((jacket) => ({
  ...jacket,
  how: howToUnlock(jacket.unlock),
}));

/** Titles by stamps earned; the last one needs the whole notebook. */
const TITLES: ReadonlyArray<{ min: number | 'all'; name: string }> = [
  { min: 0, name: 'Turista' },
  { min: 3, name: 'Aprendiz' },
  { min: 8, name: 'Rider' },
  { min: 14, name: 'Local' },
  { min: 'all', name: 'Guia da montanha' },
];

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
    if (!this.jacketUnlocked(this.profile.jacket)) this.profile.jacket = DEFAULT_JACKET_ID;
  }

  get stampCount(): number {
    return this.earned.size;
  }

  get stampTotal(): number {
    return this.pistes.length * STAMP_KINDS.length;
  }

  get title(): string {
    let name = TITLES[0]!.name;
    for (const title of TITLES) {
      if (this.stampTotal > 0 && this.stampCount >= this.titleMin(title.min)) name = title.name;
    }
    return name;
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
        clean: facts.falls === 0 && skidShare(facts) <= CLEAN_SKID_MAX,
        style: facts.trickScore >= styleTarget(piste),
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

  /**
   * What the heliski guide asks for: mastery proved on the mountain, never
   * bought. The black run is the yardstick — a medal on it, a clean line on
   * it, and the advanced lesson.
   */
  heliskiRequirements(): Array<{ label: string; done: boolean }> {
    const lesson = lessonById(ADVANCED_LESSON_ID)!;
    return [
      {
        label: `Aula "${lesson.name}" com ${lesson.instructor}`,
        done: this.lessonDone(lesson.id),
      },
      { label: 'Medalha na Ridge Run', done: this.earned.has(stampId(HELISKI_PISTE_ID, 'medal')) },
      {
        label: 'Linha limpa na Ridge Run',
        done: this.earned.has(stampId(HELISKI_PISTE_ID, 'clean')),
      },
    ];
  }

  get heliskiCleared(): boolean {
    return this.profile.heliski;
  }

  /**
   * The guide checks the list: clears the rider the first time everything is
   * done. Returns the jackets that unlocked (empty when nothing changed).
   */
  checkHeliski(): Jacket[] {
    if (this.profile.heliski || !this.heliskiRequirements().every((r) => r.done)) return [];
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
    const jacket = JACKETS.find((j) => j.id === id);
    if (!jacket) return false;
    const unlock = jacket.unlock;
    if (unlock === null) return true;
    if ('stamp' in unlock) return this.earned.has(unlock.stamp);
    if ('events' in unlock) return this.profile.eventsWon >= unlock.events;
    if ('heliski' in unlock) return this.profile.heliski;
    const min = unlock.count === 'all' ? this.stampTotal : unlock.count;
    return this.stampTotal > 0 && this.stampCount >= min;
  }

  unlockedJackets(): Jacket[] {
    return JACKETS.filter((j) => this.jacketUnlocked(j.id));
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
    const target = styleTarget(piste);
    return run
      ? `Faltam ${formatPts(Math.max(0, target - run.trickScore))} pts em manobras`
      : `${formatPts(target)} pts em manobras numa descida`;
  }

  private persist(): void {
    this.store.save(this.profile);
  }
}

function skidShare(run: RunFacts): number {
  return run.timeSec > 0 ? run.skidSec / run.timeSec : 0;
}

function styleTarget(piste: PisteInfo): number {
  return piste.styleTarget ?? DEFAULT_STYLE_TARGET;
}

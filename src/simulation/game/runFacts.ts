/** What a finished run is and how it is judged: the facts a run reports, the
 * clean-line rule, the per-piste style target, the medal ladder and the
 * record store — plus the stamp vocabulary (kinds, ids, labels) the run
 * stamps are named with. Pure leaf shared by the session, the notebook and
 * the day's events; owned here (not in GameSession, not in Notebook) so the
 * game layer stays acyclic and the rules exist exactly once.
 *
 * PisteInfo is the game-layer projection of a mountain's resolved piste row
 * (pinepeak's pisteCatalog ResolvedPiste): id, name, startRegionId, medals
 * and the style target — never the geometry. Every catalog row satisfies it.
 */

export type Medal = 'gold' | 'silver' | 'bronze' | null;

export interface PisteInfo {
  id: string;
  name: string;
  startRegionId: string;
  /** Medal targets (s): gold / silver / bronze. */
  medals: readonly [number, number, number];
  /** Trick points in one run for the notebook's style stamp. */
  styleTarget?: number;
}

/** The piste a start region opens (null: it starts none) — the reverse
 *  lookup of PisteInfo.startRegionId, defined once for the game layer. The
 *  mountain's catalog carries its own over the resolved rows. */
export function byStartRegion(
  pistes: readonly PisteInfo[],
  startRegionId: string,
): PisteInfo | null {
  return pistes.find((piste) => piste.startRegionId === startRegionId) ?? null;
}

export function medalFor(timeSec: number, targets: readonly [number, number, number]): Medal {
  if (timeSec <= targets[0]) return 'gold';
  if (timeSec <= targets[1]) return 'silver';
  if (timeSec <= targets[2]) return 'bronze';
  return null;
}

/** Best times, injected so the app can persist them and tests can pin them. */
export interface RecordStore {
  best(pisteId: string): number | null;
  save(pisteId: string, timeSec: number): void;
}

/** What a finished run tells the notebook (and the day's run events). */
export interface RunFacts {
  pisteId: string;
  timeSec: number;
  falls: number;
  skidSec: number;
  /** Points from tricks landed during the run (no pickups, no medal bonus). */
  trickScore: number;
}

/** A clean line: no falls and at most this share of the run spent skidding. */
export const CLEAN_SKID_MAX = 0.25;
/** Trick points in ONE run for the style stamp, when the piste sets none. */
export const DEFAULT_STYLE_TARGET = 1000;

/** Share of the run spent skidding (an untimed run reads as 0 — nothing skidded). */
export function skidShare(facts: Pick<RunFacts, 'timeSec' | 'skidSec'>): number {
  return facts.timeSec > 0 ? facts.skidSec / facts.timeSec : 0;
}

export interface CleanLineOptions {
  /**
   * Refuse an untimed run outright (timeSec <= 0). The day's clean event
   * judges with it on — a run that never really started wins nothing. The
   * notebook's clean stamp judges only the riding (skidShare already reads
   * an untimed run as 0% skidded). The two callers always disagreed on this
   * degenerate case; the flag keeps each one's behavior while the rule
   * itself stays defined once.
   */
  requireTimed?: boolean;
}

/** The clean-line rule, defined once: no falls and little skidding. */
export function isCleanLine(facts: RunFacts, options: CleanLineOptions = {}): boolean {
  if (options.requireTimed === true && facts.timeSec <= 0) return false;
  return facts.falls === 0 && skidShare(facts) <= CLEAN_SKID_MAX;
}

/** Trick points in one run for the style stamp: the piste's own, else the default. */
export function styleTargetFor(piste: PisteInfo): number {
  return piste.styleTarget ?? DEFAULT_STYLE_TARGET;
}

/** The kinds of run stamps a piste holds (the run-judged ones and flakes). */
export type StampKind = 'medal' | 'clean' | 'style' | 'flakes';

/** A stamp's label, as every hint and jacket sentence names it. */
export const STAMP_LABEL: Record<StampKind, string> = {
  medal: 'Medalha',
  clean: 'Linha limpa',
  style: 'Estilo',
  flakes: 'Flocos',
};

/** A stamp's id: `<pisteId>:<kind>` (the profile stores these strings). */
export function stampId(pisteId: string, kind: StampKind): string {
  return `${pisteId}:${kind}`;
}

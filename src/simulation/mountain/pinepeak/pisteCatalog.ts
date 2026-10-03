import { PISTES, type PisteLayout } from './pinepeakLayout';

/**
 * The resolved piste catalog — the home of piste identity ("a identidade de
 * uma pista mora aqui"). A run's id conventions are minted here, exactly
 * once, and every consumer reads them off these rows instead of re-spelling
 * them:
 *
 *   `start-<pisteId>`  the run-start region that opens a timed run;
 *   `retry-<pisteId>`  where "back to the start" puts the rider.
 *
 * A ResolvedPiste is the authored layout (PisteLayout) plus those ids — the
 * authoring-resolution layer, NOT a PisteDefinition: centerline y, gates and
 * spawns need the baked terrain, so pinepeakMountain turns these rows into
 * the semantic definition, and the bundle projects them into game content.
 */

/** The run-start region id of a piste: `start-<pisteId>`. Minted only here. */
export function startRegionId(pisteId: string): string {
  return `start-${pisteId}`;
}

/** Where "back to the start" puts the rider: `retry-<pisteId>`. Minted only here. */
export function retrySpawnId(pisteId: string): string {
  return `retry-${pisteId}`;
}

/** One authored piste with its identity resolved (see the module doc). */
export interface ResolvedPiste extends PisteLayout {
  /** The run-start region that opens a timed run on this piste. */
  startRegionId: string;
  /** The spawn a rider is put back on to try this piste again. */
  retrySpawnId: string;
}

/** Every authored piste, resolved. Same order as the layout. */
export const PISTE_CATALOG: readonly ResolvedPiste[] = PISTES.map((piste) => ({
  ...piste,
  startRegionId: startRegionId(piste.id),
  retrySpawnId: retrySpawnId(piste.id),
}));

/** The resolved piste by its own id (undefined: no such piste). */
export function byId(id: string): ResolvedPiste | undefined {
  return PISTE_CATALOG.find((piste) => piste.id === id);
}

/** The resolved piste whose start region this is (undefined: it starts none). */
export function byStartRegion(regionId: string): ResolvedPiste | undefined {
  return PISTE_CATALOG.find((piste) => piste.startRegionId === regionId);
}

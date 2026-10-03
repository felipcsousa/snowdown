import { describe, expect, it } from 'vitest';
import { PISTES } from '../src/simulation/mountain/pinepeak/pinepeakLayout';
import {
  byId,
  byStartRegion,
  PISTE_CATALOG,
  retrySpawnId,
  startRegionId,
  type ResolvedPiste,
} from '../src/simulation/mountain/pinepeak/pisteCatalog';
import type { PisteInfo } from '../src/simulation/game/runFacts';

/** Compile-time: a resolved row carries everything the game layer reads. */
const ROW_IS_PISTE_INFO: ResolvedPiste extends PisteInfo ? true : never = true;

/**
 * The piste catalog is pure authoring resolution — no terrain bake. It is
 * the ONE place the `start-` / `retry-` identities exist; these tests pin
 * the shape of its exports (not greps over the tree).
 */
describe('PisteCatalog', () => {
  it('resolves every authored piste, in layout order', () => {
    expect(PISTE_CATALOG.map((p) => p.id)).toEqual(PISTES.map((p) => p.id));
    for (const piste of PISTE_CATALOG) {
      expect(piste.name, piste.id).toBe(PISTES.find((p) => p.id === piste.id)!.name);
    }
  });

  it('round-trips both lookups', () => {
    for (const piste of PISTE_CATALOG) {
      expect(byId(piste.id), piste.id).toBe(piste);
      expect(byStartRegion(piste.startRegionId), piste.id).toBe(piste);
    }
    expect(byId('no-such-piste')).toBeUndefined();
    expect(byStartRegion(startRegionId('no-such-piste'))).toBeUndefined();
  });

  it('mints the id conventions from the id alone, exactly once', () => {
    for (const piste of PISTE_CATALOG) {
      expect(piste.startRegionId, piste.id).toBe(startRegionId(piste.id));
      expect(piste.retrySpawnId, piste.id).toBe(retrySpawnId(piste.id));
    }
    // Pinned in full for one row: the region a run opens with and the spawn
    // "back to the start" warps to are this piste's ids, verbatim.
    const piste = PISTE_CATALOG[0]!;
    expect(piste.startRegionId).toBe(`start-${piste.id}`);
    expect(piste.retrySpawnId).toBe(`retry-${piste.id}`);
  });

  it('carves a medal ladder of three ascending targets', () => {
    for (const piste of PISTE_CATALOG) {
      const [gold, silver, bronze] = piste.medals;
      expect(piste.medals).toHaveLength(3);
      expect(gold, piste.id).toBeLessThan(silver);
      expect(silver, piste.id).toBeLessThan(bronze);
    }
  });

  it('keeps the style target exactly where the layout authored one', () => {
    for (const layout of PISTES) {
      expect(byId(layout.id)?.styleTarget, layout.id).toBe(layout.styleTarget);
    }
    // The park line asks for a real session; nothing else carries one.
    expect(byId('village-descent')?.styleTarget).toBe(3000);
  });

  it('rows satisfy the game layer’s PisteInfo contract', () => {
    expect(ROW_IS_PISTE_INFO).toBe(true);
    const infos: readonly PisteInfo[] = PISTE_CATALOG;
    expect(infos.map((p) => p.startRegionId)).toEqual(PISTE_CATALOG.map((p) => p.startRegionId));
  });
});

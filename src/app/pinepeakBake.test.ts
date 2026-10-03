import { describe, expect, it } from 'vitest';
import { bakePinePeakSync, fromTransferable, toTransferable } from './pinepeakBake';

describe('pinepeakBake (worker path)', () => {
  it('survives structured clone and rebuilds heightAt from the grid', () => {
    const baked = bakePinePeakSync();
    const cloned = fromTransferable(structuredClone(toTransferable(baked)));
    for (const [x, z] of [
      [0, 0],
      [150, -790],
      [-600, 400],
      [955, -235],
    ] as const) {
      expect(cloned.mountain.terrain.heightAt(x, z)).toBeCloseTo(
        baked.mountain.terrain.heightAt(x, z),
        6,
      );
      expect(cloned.mountain.terrain.padBlend(x, z)).toBe(baked.mountain.terrain.padBlend(x, z));
      expect(cloned.mountain.terrain.padGullyMask(x, z)).toBeCloseTo(
        baked.mountain.terrain.padGullyMask(x, z),
        6,
      );
    }
    expect(cloned.scenery.obstacles.indices.length).toBe(baked.scenery.obstacles.indices.length);
    expect(cloned.scenery.trees.core.length).toBe(baked.scenery.trees.core.length);
    expect(cloned.mountain.definition.pistes.map((p) => p.id)).toEqual(
      baked.mountain.definition.pistes.map((p) => p.id),
    );
  }, 60000);
});

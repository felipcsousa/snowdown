import { describe, expect, it } from 'vitest';
import { buildPinePeakMountain } from './pinepeakMountain';
import { SHOULDER_RUN, flight, jumpProfile, jumpTailM, kickerMesh } from './pinepeakFeatures';

/** Lip speed each size is shaped for (km/h on the signs: 40 / 47 / 54). */
const DESIGN_LIP_MS = { S: 11, M: 13, L: 15 } as const;

const mountain = buildPinePeakMountain();
const kickers = mountain.definition.kickers!;

describe('PinePeak park jumps (P20 contract)', () => {
  it('every jump is in the definition with a legible, ordered profile', () => {
    expect(kickers.length).toBe(mountain.kickers.length);
    expect(kickers.length).toBeGreaterThan(5);
    for (const k of kickers) {
      // A table: at most 1.3× the lip, shaped under the design flight.
      expect(k.deckHeight).toBeLessThanOrEqual(k.height * 1.3 + 1e-9);
      expect(k.profile!.length).toBeGreaterThan(20);
      expect(k.sweetFromM).toBeGreaterThan(k.deckLength); // clear of the knuckle
      expect(k.sweetToM).toBeGreaterThan(k.sweetFromM + 3);
      expect(k.approachM).toBeGreaterThan(40);
    }
  });

  it('the table stays under the design flight, then the landing falls back to the snow', () => {
    for (const k of kickers) {
      expect(jumpProfile(k, 0)).toBeCloseTo(k.height);
      expect(jumpProfile(k, jumpTailM(k))).toBeCloseTo(0, 5);
      // monotone down from the knuckle (no bump to catch a rider)
      let prev = Infinity;
      for (let d = k.deckLength; d <= jumpTailM(k); d += 0.5) {
        const y = jumpProfile(k, d);
        expect(y).toBeLessThanOrEqual(prev + 1e-9);
        prev = y;
      }
      // the design flight clears the table and comes down in the sweet spot
      const f = flight(k, mountain.terrain.heightAt, DESIGN_LIP_MS[k.size], 1.0);
      expect(f.distanceM).toBeGreaterThanOrEqual(k.sweetFromM - 0.5);
      expect(f.distanceM).toBeLessThanOrEqual(k.sweetToM + 0.5);
      expect(f.impactMs).toBeLessThan(6.5);
    }
  });

  it('the solid grows out of the snow with shoulders, not walls', () => {
    const k = kickers[0]!;
    const { positions, indices, surfaceCount } = kickerMesh(k, mountain.terrain.heightAt);
    expect(surfaceCount).toBeGreaterThan(0);
    expect(indices.length).toBeGreaterThan(surfaceCount);
    // Every shoulder foot sits out from the edge by ~SHOULDER_RUN × height.
    let maxAcross = 0;
    for (let i = 0; i < positions.length; i += 3) {
      const dx = positions[i]! - k.origin.x;
      const dz = positions[i + 2]! - k.origin.z;
      maxAcross = Math.max(maxAcross, Math.abs(-dx * k.dirZ + dz * k.dirX));
    }
    expect(maxAcross).toBeGreaterThan(k.width / 2 + k.deckHeight * SHOULDER_RUN * 0.8);
  });

  it('jumps keep an open through-line: the centreline passes clear of every footprint', () => {
    for (const k of kickers) {
      const piste = mountain.definition.pistes.find((p) => p.id === k.pisteId)!;
      for (const c of piste.centerline) {
        const dx = c.x - k.origin.x;
        const dz = c.z - k.origin.z;
        const along = dx * k.dirX + dz * k.dirZ;
        if (along < 0 || along > k.length + jumpTailM(k)) continue;
        const across = Math.abs(-dx * k.dirZ + dz * k.dirX);
        const foot = (k.width / 2) * 1.15 + Math.max(k.height, k.deckHeight) * SHOULDER_RUN;
        expect(across, k.id).toBeGreaterThan(foot + 1);
      }
    }
  });

  it('jibs carry ids and kinds (one down box in the park)', () => {
    const jibs = mountain.definition.jibs!;
    expect(new Set(jibs.map((j) => j.id)).size).toBe(jibs.length);
    expect(jibs.some((j) => j.kind === 'down')).toBe(true);
    const down = jibs.find((j) => j.kind === 'down')!;
    const box = jibs.find((j) => j.kind === 'box')!;
    const drop = (j: typeof down) => j.a.y - j.b.y;
    expect(drop(down)).toBeGreaterThan(drop(box));
  });
});

import { describe, expect, it } from 'vitest';
import { placePinePeakScenery } from '../src/render/mountain/pinepeak/pinepeakWorld';
import { gameplayGap } from '../src/render/mountain/pinepeak/pinepeakEnclosure';
import { bakePinePeakTerrain } from '../src/simulation/mountain/pinepeak/pinepeakTerrain';
import { buildPinePeakMountain } from '../src/simulation/mountain/pinepeak/pinepeakMountain';

/**
 * The arrival-area beacons and the enclosure are pure scenery: they must never
 * stand on a piste, a lift line or a station pad.
 */
describe('PinePeak beacons and enclosure', { timeout: 60_000 }, () => {
  const terrain = bakePinePeakTerrain();
  const mountain = buildPinePeakMountain(terrain);
  const scenery = placePinePeakScenery(mountain);
  const lifts = mountain.definition.lifts;

  it('one mast on the village plaza and a cluster at every lift base', () => {
    expect(scenery.beacons.filter((m) => m.zone === 'village').length).toBe(1);
    for (const id of ['summit-express', 'pine-lift', 'ridge-lift']) {
      expect(scenery.beacons.filter((m) => m.zone === id).length, id).toBeGreaterThanOrEqual(1);
    }
  });

  it('no mast touches a piste, a lift line or a station pad', () => {
    for (const m of scenery.beacons) {
      expect(gameplayGap(terrain, lifts, m.x, m.z), `${m.zone} ${m.x},${m.z}`).toBeGreaterThan(7);
    }
  });

  it('no berm touches gameplay', () => {
    for (const b of scenery.berms) {
      expect(gameplayGap(terrain, lifts, b.x, b.z)).toBeGreaterThan(8);
    }
  });
});

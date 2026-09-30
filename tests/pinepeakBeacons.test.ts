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

  it('a line of masts on the village plaza and a cluster at every lift base', () => {
    // A single 30 m mast with five stacked flags read as a floating tower of
    // blocks: the plaza flies a line of short single-flag masts instead.
    const village = scenery.beacons.filter((m) => m.zone === 'village');
    expect(village.length).toBeGreaterThanOrEqual(3);
    expect(village.length).toBeLessThanOrEqual(5);
    for (const m of village) expect(m.colors.length, 'one flag per plaza mast').toBe(1);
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

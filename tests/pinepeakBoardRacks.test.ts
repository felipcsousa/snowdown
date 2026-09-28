import { describe, expect, it } from 'vitest';
import {
  bakePinePeakTerrain,
  type PinePeakTerrain,
} from '../src/simulation/mountain/pinepeak/pinepeakTerrain';
import { buildPinePeakMountain } from '../src/simulation/mountain/pinepeak/pinepeakMountain';
import {
  BOARD_RACKS,
  BOARD_RACK_BOX,
} from '../src/render/mountain/pinepeak/pinepeakBoardRacks';
import { liftClearance } from '../src/render/mountain/placement';

/**
 * The snowboard racks are hand-placed next to the lift base stations, which
 * is exactly where the groomed corridors converge — so their spots are
 * asserted against the terrain, not eyeballed.
 */

let terrain: PinePeakTerrain | null = null;
const baked = (): PinePeakTerrain => (terrain ??= bakePinePeakTerrain());

const halfDiagonal = Math.hypot(BOARD_RACK_BOX.width, BOARD_RACK_BOX.depth) / 2;

describe('PinePeak board racks', () => {
  it('no rack stands in a piste corridor', () => {
    for (const rack of BOARD_RACKS) {
      for (const profile of baked().pisteProfiles) {
        for (const p of profile.samples) {
          const d = Math.hypot(p.x - rack.x, p.z - rack.z);
          expect(
            d,
            `rack at ${rack.x},${rack.z} vs ${profile.id}`,
          ).toBeGreaterThan(profile.halfWidth + halfDiagonal);
        }
      }
    }
  });

  it('no rack sits on a lift line', () => {
    const clearance = liftClearance(buildPinePeakMountain(baked()).definition);
    for (const rack of BOARD_RACKS) {
      expect(clearance(rack.x, rack.z), `rack at ${rack.x},${rack.z}`).toBeGreaterThan(8);
    }
  });

  it('no rack floats or sinks into the ground', () => {
    for (const rack of BOARD_RACKS) {
      // Feet sink 0.06 m by design; the ground must stay within a boot's depth
      // of flat, or the rack would tilt on a slope.
      const around = [
        baked().heightAt(rack.x, rack.z),
        baked().heightAt(rack.x + 0.9, rack.z),
        baked().heightAt(rack.x - 0.9, rack.z),
        baked().heightAt(rack.x, rack.z + 0.6),
        baked().heightAt(rack.x, rack.z - 0.6),
      ];
      const spread = Math.max(...around) - Math.min(...around);
      expect(spread, `rack at ${rack.x},${rack.z} is not on flat ground`).toBeLessThan(0.35);
    }
  });
});

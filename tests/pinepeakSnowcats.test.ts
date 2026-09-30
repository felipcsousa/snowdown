import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import {
  bakePinePeakTerrain,
  type PinePeakTerrain,
} from '../src/simulation/mountain/pinepeak/pinepeakTerrain';
import { buildPinePeakMountain } from '../src/simulation/mountain/pinepeak/pinepeakMountain';
import {
  SNOWCATS,
  SNOWCAT_BOX,
  snowcatMatrix,
} from '../src/render/mountain/pinepeak/pinepeakSnowcats';
import { BOARD_RACKS } from '../src/render/mountain/pinepeak/pinepeakBoardRacks';
import { liftStationPlacements } from '../src/render/mountain/pinepeak/pinepeakStations';
import { placePinePeakScenery } from '../src/render/mountain/pinepeak/pinepeakWorld';
import { liftClearance } from '../src/render/mountain/placement';

/**
 * The parked snowcats are hand-placed set dressing, so their spots are
 * asserted against the terrain, the pistes, the lifts and the other props
 * rather than eyeballed. A groomer is 9.9 × 4.1 m: keeping it off a corridor
 * means clearing the corridor by the box's half-diagonal.
 */

let terrain: PinePeakTerrain | null = null;
const baked = (): PinePeakTerrain => (terrain ??= bakePinePeakTerrain());

const halfDiagonal = Math.hypot(SNOWCAT_BOX.width, SNOWCAT_BOX.depth) / 2;

/** Ground under the footprint: centre, both ends and both flanks of the box. */
function footprintHeights(spot: { x: number; z: number; yaw: number }): number[] {
  const fx = Math.sin(spot.yaw);
  const fz = Math.cos(spot.yaw);
  const out: number[] = [];
  for (const a of [-0.5, 0, 0.5]) {
    for (const b of [-0.5, 0, 0.5]) {
      const la = a * SNOWCAT_BOX.depth;
      const lb = b * SNOWCAT_BOX.width;
      out.push(baked().heightAt(spot.x + fx * la + fz * lb, spot.z + fz * la - fx * lb));
    }
  }
  return out;
}

describe('PinePeak snowcats', () => {
  it('there are one to three, all distinct', () => {
    expect(SNOWCATS.length).toBeGreaterThanOrEqual(1);
    expect(SNOWCATS.length).toBeLessThanOrEqual(3);
    for (const a of SNOWCATS) {
      for (const b of SNOWCATS) {
        if (a !== b) expect(Math.hypot(a.x - b.x, a.z - b.z)).toBeGreaterThan(40);
      }
    }
  });

  it('no snowcat stands in a piste corridor', () => {
    for (const cat of SNOWCATS) {
      for (const profile of baked().pisteProfiles) {
        for (const p of profile.samples) {
          const d = Math.hypot(p.x - cat.x, p.z - cat.z);
          expect(d, `cat at ${cat.x},${cat.z} vs ${profile.id}`).toBeGreaterThan(
            profile.halfWidth + halfDiagonal,
          );
        }
      }
    }
  });

  it('no snowcat sits on a lift line, a station pad, a rack or a building', () => {
    const mountain = buildPinePeakMountain(baked());
    const clearance = liftClearance(mountain.definition);
    const stations = mountain.definition.lifts.flatMap((l) => liftStationPlacements(l, 5.2));
    const { buildings } = placePinePeakScenery(mountain);
    for (const cat of SNOWCATS) {
      const where = `cat at ${cat.x},${cat.z}`;
      expect(clearance(cat.x, cat.z), where).toBeGreaterThan(halfDiagonal + 8);
      for (const st of stations) {
        // The station pad's farthest corner is ~16 m from its centre.
        expect(Math.hypot(st.root.x - cat.x, st.root.z - cat.z), where).toBeGreaterThan(
          halfDiagonal + 16 + 2,
        );
      }
      for (const rack of BOARD_RACKS) {
        expect(Math.hypot(rack.x - cat.x, rack.z - cat.z), where).toBeGreaterThan(halfDiagonal + 4);
      }
      for (const b of buildings) {
        expect(Math.hypot(b.x - cat.x, b.z - cat.z), where).toBeGreaterThan(
          halfDiagonal + Math.hypot(b.width, b.depth) / 2 + 2,
        );
      }
    }
  });

  it('no snowcat floats or sinks into the ground', () => {
    for (const cat of SNOWCATS) {
      const heights = footprintHeights(cat);
      const spread = Math.max(...heights) - Math.min(...heights);
      // The cat tilts to the plane under it, so a gentle slope is fine; a
      // ledge under one end is not.
      expect(spread, `cat at ${cat.x},${cat.z} is not on even ground`).toBeLessThan(1.0);
    }
  });

  it('the tilted model stays within a hand of the snow at every corner', () => {
    for (const cat of SNOWCATS) {
      const m = snowcatMatrix(cat, baked().heightAt);
      for (const sx of [-1, 1]) {
        for (const sz of [-1, 1]) {
          const corner = new THREE.Vector3(
            (sx * SNOWCAT_BOX.width) / 2,
            0,
            (sz * SNOWCAT_BOX.depth) / 2,
          ).applyMatrix4(m);
          const gap = corner.y - baked().heightAt(corner.x, corner.z);
          expect(Math.abs(gap), `cat at ${cat.x},${cat.z}`).toBeLessThan(0.6);
        }
      }
    }
  });
});

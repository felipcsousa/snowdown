import { describe, expect, it } from 'vitest';
import { PISTES } from '../src/simulation/mountain/pinepeak/pinepeakLayout';
import { ride } from './helpers/pinepeakAutopilot';

/**
 * PinePeak rideability: an autopilot that steers along each piste's
 * centerline (Simple mode, brakes above a cruise speed) must complete a
 * TIMED run on every piste — start gate → associated finish — on the real
 * Rapier world with every obstacle collider in place. Also reports the
 * times the medal targets are calibrated against.
 */

describe('PinePeak — every piste is a completable timed run', () => {
  for (const layout of PISTES) {
    it(`${layout.name} (${layout.difficulty})`, { timeout: 180_000 }, async () => {
      const result = await ride(layout.id);
      console.log(
        `[ride] ${layout.id}: ${result.finished ? result.timeSec.toFixed(1) + ' s' : 'DNF'} · ground clearance ${result.minTerrainClearance.toFixed(3)} m · board penetration ${result.maxRenderedBoardPenetration.toFixed(3)} m · falls ${result.falls} · medals ${layout.medals.join('/')}`,
      );
      expect(result.finished).toBe(true);
      expect(result.minTerrainClearance).toBeGreaterThan(0.65);
      expect(result.maxRenderedBoardPenetration).toBeLessThan(0.01);
      expect(result.falls).toBeLessThanOrEqual(2);
      // Bronze is within reach of a careful (braking) rider; gold is not.
      expect(result.timeSec).toBeLessThan(layout.medals[2]);
      expect(result.timeSec).toBeGreaterThan(layout.medals[0]);
    });
  }
});

import { describe, expect, it } from 'vitest';
import { lessonById } from '../src/simulation/game/Lesson';
import { regionContains } from '../src/simulation/mountain/MountainDefinition';
import {
  buildPinePeakMountain,
  retrySpawnId,
} from '../src/simulation/mountain/pinepeak/pinepeakMountain';
import { bakePinePeakTerrain } from '../src/simulation/mountain/pinepeak/pinepeakTerrain';

/**
 * The instructors stand where a lesson can start: beside their piste's top,
 * reachable from "back to the start", never inside a lift's boarding gate
 * (the interact press there belongs to the lift).
 */
describe('PinePeak instructors', () => {
  const mountain = buildPinePeakMountain(bakePinePeakTerrain());
  const { definition, instructors } = mountain;

  it('each teaches a known lesson, on the snow of its own piste', () => {
    expect(instructors.length).toBe(3);
    for (const spot of instructors) {
      expect(lessonById(spot.lessonId), spot.lessonId).not.toBeNull();
      const { x, y, z } = spot.position;
      expect(y).toBeCloseTo(mountain.terrain.heightAt(x, z), 5);
      const profile = mountain.terrain.pisteProfiles.find((p) => p.id === spot.pisteId)!;
      const nearest = Math.min(...profile.samples.map((s) => Math.hypot(s.x - x, s.z - z)));
      expect(nearest).toBeLessThan(profile.halfWidth);
      expect(nearest).toBeGreaterThan(profile.halfWidth * 0.5);
    }
  });

  it('stand clear of every boarding gate and near the retry spawn', () => {
    const boarding = definition.regions.filter((region) => region.kind === 'lift-boarding');
    for (const spot of instructors) {
      const { x, z } = spot.position;
      for (const region of boarding) expect(regionContains(region, x, z), region.id).toBe(false);
      const retry = definition.spawnPoints.find((s) => s.id === retrySpawnId(spot.pisteId))!;
      expect(Math.hypot(retry.position.x - x, retry.position.z - z)).toBeLessThan(45);
    }
  });

  it('the lodge door and the guide stand on the plaza, apart, clear of the lifts', () => {
    const boarding = definition.regions.filter((region) => region.kind === 'lift-boarding');
    const { lodgeDoor, guide } = mountain;
    for (const spot of [lodgeDoor, guide]) {
      expect(spot.y).toBeCloseTo(mountain.terrain.heightAt(spot.x, spot.z), 5);
      for (const region of boarding) {
        expect(regionContains(region, spot.x, spot.z), region.id).toBe(false);
      }
    }
    // Far enough apart that standing at one never offers the other.
    expect(Math.hypot(lodgeDoor.x - guide.x, lodgeDoor.z - guide.z)).toBeGreaterThan(8 + 2);
  });
});

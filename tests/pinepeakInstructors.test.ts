import { describe, expect, it } from 'vitest';
import { lessonById } from '../src/simulation/game/Lesson';
import { regionContains } from '../src/simulation/mountain/MountainDefinition';
import {
  buildPinePeakMountain,
  retrySpawnId,
} from '../src/simulation/mountain/pinepeak/pinepeakMountain';
import { bakePinePeakTerrain } from '../src/simulation/mountain/pinepeak/pinepeakTerrain';
import {
  HELICOPTER_BOX,
  HELIPAD_RADIUS_M,
} from '../src/simulation/mountain/pinepeak/pinepeakInstructors';
import { placePinePeakScenery } from '../src/render/mountain/pinepeak/pinepeakWorld';
import { ambientKeepOuts } from '../src/render/mountain/pinepeak/pinepeakAmbientProps';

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

  it('the helicopter is parked on open, flat plaza with the guide beside it', () => {
    const { helipad, guide, terrain } = mountain;
    const { x, z } = helipad.position;
    const scenery = placePinePeakScenery(mountain);
    const reach = HELIPAD_RADIUS_M + 2;
    for (const b of scenery.buildings) {
      const clear = Math.hypot(b.x - x, b.z - z) - Math.hypot(b.width, b.depth) / 2;
      expect(clear).toBeGreaterThan(reach);
    }
    for (const prop of ambientKeepOuts()) {
      expect(Math.hypot(prop.x - x, prop.z - z) - prop.radius).toBeGreaterThan(HELIPAD_RADIUS_M);
    }
    for (const lift of definition.lifts) {
      for (const p of lift.path) expect(Math.hypot(p.x - x, p.z - z)).toBeGreaterThan(40);
    }
    // Flat under the skids, and never on groomed snow.
    const { grid } = terrain;
    for (let a = 0; a < 12; a++) {
      const px = x + Math.cos((a * Math.PI) / 6) * reach;
      const pz = z + Math.sin((a * Math.PI) / 6) * reach;
      expect(Math.abs(terrain.heightAt(px, pz) - helipad.position.y)).toBeLessThan(0.2);
      const c = Math.round((px - grid.originX) / grid.cellSize);
      const r = Math.round((pz - grid.originZ) / grid.cellSize);
      expect(grid.groomed[r * grid.cols + c]).toBe(0);
    }
    // The guide waits at the pad's edge, outside the machine's own box.
    const d = Math.hypot(guide.x - x, guide.z - z);
    expect(d).toBeGreaterThan(HELIPAD_RADIUS_M);
    expect(d).toBeLessThan(HELIPAD_RADIUS_M + 6);
    const fx = Math.sin(helipad.yaw);
    const fz = Math.cos(helipad.yaw);
    const along = (guide.x - x) * fx + (guide.z - z) * fz + HELICOPTER_BOX.behindM * 1.2;
    const across = (guide.x - x) * fz - (guide.z - z) * fx;
    const inside =
      Math.abs(along) < HELICOPTER_BOX.depth * 0.6 + 1 &&
      Math.abs(across) < HELICOPTER_BOX.width * 0.6 + 1;
    expect(inside).toBe(false);
  });
});

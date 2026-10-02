import { describe, expect, it } from 'vitest';
import { PISTES } from '../src/simulation/mountain/pinepeak/pinepeakLayout';
import { bakePinePeakTerrain } from '../src/simulation/mountain/pinepeak/pinepeakTerrain';
import {
  buildPinePeakMountain,
  retrySpawnId,
} from '../src/simulation/mountain/pinepeak/pinepeakMountain';
import { regionById, regionContains } from '../src/simulation/mountain/MountainDefinition';

/**
 * "Back to the start": every piste has a spawn just uphill of its gate, so a
 * retry opens the run by crossing the gate like any other descent.
 */
describe('PinePeak retry spawns', () => {
  const mountain = buildPinePeakMountain(bakePinePeakTerrain());
  const definition = mountain.definition;

  it('every piste has one, on the snow, outside every start gate', () => {
    const starts = definition.regions.filter((region) => region.kind === 'run-start');
    for (const piste of PISTES) {
      const spawn = definition.spawnPoints.find((s) => s.id === retrySpawnId(piste.id));
      expect(spawn, piste.id).toBeDefined();
      const { x, y, z } = spawn!.position;
      expect(y - mountain.terrain.heightAt(x, z)).toBeCloseTo(1.2, 5);
      for (const start of starts) expect(regionContains(start, x, z), start.id).toBe(false);
    }
  });

  it('faces its own gate, a short ride away', () => {
    for (const piste of PISTES) {
      const spawn = definition.spawnPoints.find((s) => s.id === retrySpawnId(piste.id))!;
      const gate = regionById(definition, `start-${piste.id}`)!;
      const dx = gate.position.x - spawn.position.x;
      const dz = gate.position.z - spawn.position.z;
      const distance = Math.hypot(dx, dz);
      expect(distance).toBeGreaterThan(gate.radius);
      expect(distance).toBeLessThan(gate.radius + 30);
      const yaw = (spawn.yawDeg * Math.PI) / 180;
      const facing = (Math.sin(yaw) * dx - Math.cos(yaw) * dz) / distance;
      expect(facing).toBeGreaterThan(0.95);
      expect(spawn.position.y).toBeGreaterThan(gate.position.y);
    }
  });
});

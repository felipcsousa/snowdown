import { describe, expect, it } from 'vitest';
import { buildGrayboxMountain, grayboxBaseHeight } from './grayboxMountain';
import { terrainHeightAt } from '../../../src/simulation/mountain/TerrainGrid';

// Coarse grid: enough resolution for corridor/height sanity, fast to bake.
const runtime = buildGrayboxMountain({ cellSize: 10 });

describe('grayboxBaseHeight', () => {
  it('descends from summit to base along the fall line', () => {
    expect(grayboxBaseHeight(0, 0)).toBeGreaterThan(540);
    expect(grayboxBaseHeight(0, -680)).toBeGreaterThan(250);
    expect(grayboxBaseHeight(0, -680)).toBeLessThan(340);
    expect(grayboxBaseHeight(0, -1400)).toBeLessThan(60);
  });

  it('rises at the containment borders', () => {
    expect(grayboxBaseHeight(690, -600)).toBeGreaterThan(grayboxBaseHeight(400, -600));
    expect(grayboxBaseHeight(0, -1550)).toBeGreaterThan(grayboxBaseHeight(0, -1400));
  });
});

describe('graybox mountain runtime', () => {
  it('piste centerlines descend monotonically on the groomed surface', () => {
    for (const piste of runtime.definition.pistes) {
      // Black tem um kicker: subidas locais de até ~4 m são o jump.
      const riseTolerance = piste.difficulty === 'black' ? 4.1 : 0;
      for (let i = 1; i < piste.centerline.length; i++) {
        const prev = piste.centerline[i - 1]!;
        const next = piste.centerline[i]!;
        expect(next.y).toBeLessThan(prev.y + riseTolerance);
      }
    }
  });

  it('groomed corridor matches the piste profile (not the raw base)', () => {
    const blue = runtime.definition.pistes[0]!;
    for (const point of blue.centerline) {
      const surface = terrainHeightAt(runtime.terrain, point.x, point.z);
      expect(Math.abs(surface - point.y)).toBeLessThan(1.5);
    }
  });

  it('regions and spawns sit at or above the terrain surface', () => {
    for (const region of runtime.definition.regions) {
      const ground = terrainHeightAt(runtime.terrain, region.position.x, region.position.z);
      expect(region.position.y).toBeGreaterThanOrEqual(ground);
    }
    for (const spawn of runtime.definition.spawnPoints) {
      const ground = terrainHeightAt(runtime.terrain, spawn.position.x, spawn.position.z);
      expect(spawn.position.y).toBeGreaterThanOrEqual(ground);
    }
  });

  it('lift path clears the terrain along its whole length', () => {
    const lift = runtime.definition.lifts[0]!;
    for (const point of lift.path) {
      const ground = terrainHeightAt(runtime.terrain, point.x, point.z);
      expect(point.y).toBeGreaterThan(ground + 8);
    }
    expect(lift.bottomStation.y).toBeLessThan(lift.topStation.y);
  });

  it('descends ~500 m of vertical from summit spawn to finish', () => {
    const spawn = runtime.definition.spawnPoints[0]!;
    const finish = runtime.definition.regions.find((r) => r.kind === 'run-finish')!;
    const drop = spawn.position.y - finish.position.y;
    expect(drop).toBeGreaterThan(450);
    expect(drop).toBeLessThan(650);
  });

  it('black corridor is narrower than red, red narrower than blue', () => {
    const [blue, red, black] = runtime.definition.pistes;
    expect(blue!.width).toBeGreaterThan(red!.width);
    expect(red!.width).toBeGreaterThan(black!.width);
  });
});

import { buildGrayboxMountain } from '../simulation/mountain/graybox/grayboxMountain';
import { createGrayboxMountainWorld } from '../simulation/mountain/graybox/grayboxWorld';
import { terrainHeightAt } from '../simulation/mountain/TerrainGrid';
import type { MountainBundle } from './mountainBundle';

/**
 * The `#graybox` fixture mountain as a bundle: procedural grid world kept
 * for regression (P11) — everything the GameApp needs, nothing it shouldn't
 * see.
 */
export function buildGrayboxBundle(): MountainBundle {
  const mountain = buildGrayboxMountain({ cellSize: 5 });
  return {
    definition: mountain.definition,
    worldSetup: createGrayboxMountainWorld(mountain),
    attach(renderer, chairCountOf) {
      renderer.addMountainWorld(
        mountain.terrain,
        mountain.definition,
        (x, z) => terrainHeightAt(mountain.terrain, x, z),
        chairCountOf,
      );
    },
  };
}

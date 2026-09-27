import type { PhysicsWorld, TrimeshDesc } from '../physics/PhysicsWorld';
import type { ArenaHandles } from '../simulation/systems/WorldSetup';
import type { WorldSetup } from '../simulation/Simulation';
import { PLAYER_CAPSULE } from '../simulation/config';
import { spawnById } from '../simulation/mountain/MountainDefinition';
import {
  buildPinePeakMountain,
  PINEPEAK_IDS,
  type PinePeakMountain,
} from '../simulation/mountain/pinepeak/pinepeakMountain';
import {
  buildPinePeakWorld,
  placePinePeakScenery,
} from '../render/mountain/pinepeak/pinepeakWorld';
import type { MountainBundle } from './mountainBundle';

/**
 * Physics arena for PinePeak: the baked heightfield (same grid the renderer
 * draws) + static obstacles (trees, rocks, buildings, lift towers) + the
 * rider capsule at the summit plaza.
 */
export function createPinePeakWorld(
  mountain: PinePeakMountain,
  obstacles: TrimeshDesc | null,
): WorldSetup {
  return (physics: PhysicsWorld): ArenaHandles => {
    const ground = physics.createTerrainCollider(mountain.terrain.grid);
    if (obstacles && obstacles.indices.length > 0) physics.createTrimeshCollider(obstacles);
    const spawn = spawnById(mountain.definition, PINEPEAK_IDS.spawnSummit)!.position;
    const player = physics.createBody({
      bodyType: 'dynamic',
      shape: {
        kind: 'capsule',
        halfHeight: PLAYER_CAPSULE.halfHeight,
        radius: PLAYER_CAPSULE.radius,
      },
      position: { ...spawn },
      lockRotations: true,
      linearDamping: 0,
      // ADR-010: zero friction — grip belongs to the snowboard model.
      friction: 0,
      restitution: 0,
      ccd: true,
    });
    return { ground, player, spawn: { ...spawn } };
  };
}

/** THE game mountain: PinePeak Mountain Resort (procedural, trail-map layout). */
export function buildPinePeakBundle(): MountainBundle {
  const mountain = buildPinePeakMountain();
  const scenery = placePinePeakScenery(mountain);
  return {
    definition: mountain.definition,
    worldSetup: createPinePeakWorld(mountain, scenery.obstacles),
    attach(renderer, chairCountOf) {
      const world = buildPinePeakWorld(mountain, scenery, chairCountOf);
      renderer.addWorldVisuals(world, mountain.definition, mountain.terrain.heightAt);
      renderer.setFogRange(1100, 8500);
    },
  };
}

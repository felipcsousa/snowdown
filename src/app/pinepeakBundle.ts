import type { PhysicsWorld, TrimeshDesc } from '../physics/PhysicsWorld';
import type { ArenaHandles } from '../simulation/systems/WorldSetup';
import type { WorldSetup } from '../simulation/Simulation';
import { PLAYER_CAPSULE } from '../simulation/config';
import { spawnById } from '../simulation/mountain/MountainDefinition';
import {
  PINEPEAK_IDS,
  type PinePeakMountain,
} from '../simulation/mountain/pinepeak/pinepeakMountain';
import { buildPinePeakWorld } from '../render/mountain/pinepeak/pinepeakWorld';
import type { MountainBundle } from './mountainBundle';
import { renderTrailMap } from '../render/mountain/pinepeak/pinepeakTrailMap';
import { PINEPEAK_PRESENTATION } from '../render/presentation';
import type { PinePeakLibrary } from '../render/mountain/pinepeak/pinepeakLibrary';
import { bakePinePeakSync, type PinePeakBaked } from './pinepeakBake';
import { LAKE, PISTES, SUMMIT_Y, VILLAGE } from '../simulation/mountain/pinepeak/pinepeakLayout';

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
    const spawnPoint = spawnById(mountain.definition, PINEPEAK_IDS.spawnSummit)!;
    const spawn = spawnPoint.position;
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
    return { ground, player, spawn: { ...spawn }, spawnYaw: (spawnPoint.yawDeg * Math.PI) / 180 };
  };
}

/** THE game mountain: PinePeak Mountain Resort (procedural, trail-map layout).
 *  `library` (optional) resolves to the Blender conifers + lift parts; the
 *  world mounts on procedural fallbacks and hot-swaps them when it lands. */
export function buildPinePeakBundle(
  opts: { library?: Promise<PinePeakLibrary>; baked?: PinePeakBaked } = {},
): MountainBundle {
  // The bake normally arrives from the menu-time worker (pinepeakBake.ts).
  const { mountain, scenery } = opts.baked ?? bakePinePeakSync();
  return {
    definition: mountain.definition,
    worldSetup: createPinePeakWorld(mountain, scenery.obstacles),
    game: {
      pistes: PISTES.map((p) => ({
        id: p.id,
        name: p.name,
        startRegionId: `start-${p.id}`,
        medals: p.medals,
      })),
      tokens: mountain.tokens.map((t) => ({ id: t.id, position: t.position, air: t.air })),
      landmarks: [
        { kind: 'lake', x: LAKE.x, z: LAKE.z, rx: LAKE.rx, rz: LAKE.rz },
        { kind: 'village', x: VILLAGE.x, z: VILLAGE.z, rx: VILLAGE.radius, rz: VILLAGE.radius },
      ],
      // Trail map: Base Village 1,450 m, Summit 2,350 m.
      altitude: { baseM: 1450, scale: 900 / SUMMIT_Y },
      pisteStats: Object.fromEntries(
        mountain.terrain.pisteProfiles.map((p) => {
          const first = p.samples[0]!;
          const last = p.samples[p.samples.length - 1]!;
          const lengthM = last.s;
          return [
            p.id,
            { lengthM, avgDeg: (Math.atan((first.y - last.y) / lengthM) * 180) / Math.PI },
          ];
        }),
      ),
      trailMap: () =>
        renderTrailMap(mountain, [...scenery.trees.core, ...scenery.trees.far], scenery.buildings),
    },
    attach(renderer, chairCountOf) {
      // PinePeak's own judge targets: this map's look lives in its profile —
      // the shared tuning keeps the audited dream values.
      renderer.applyPresentation(PINEPEAK_PRESENTATION);
      const world = buildPinePeakWorld(mountain, scenery, chairCountOf);
      renderer.addWorldVisuals(world, mountain.definition, mountain.terrain.heightAt);
      opts.library?.then(
        (library) => world.applyLibrary(library),
        (error: unknown) => {
          console.warn(
            'pinepeakBundle: biblioteca Blender falhou; mantendo árvores/lifts procedurais',
            error,
          );
        },
      );
      // P16: atmospheric depth — haze builds from ~1 km and swallows the
      // ranges by 7.8 km; the chase camera clips just past it (the far
      // carpet of trees and the far terrain beyond it are never drawn).
      renderer.setFogRange(1100, 7800);
      renderer.setViewDistance(8300);
    },
  };
}

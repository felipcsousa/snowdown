import * as THREE from 'three';
import type { TrimeshDesc } from '../../../physics/PhysicsWorld';
import type { PinePeakMountain } from '../../../simulation/mountain/pinepeak/pinepeakMountain';
import type { LiftChairView, WorldVisuals } from '../../Renderer';
import { buildPinePeakTerrain } from './pinepeakTerrainMesh';
import { renderQuality } from '../../quality';
import { CABLE_GAP_M, PinePeakLiftVisuals } from './pinepeakLifts';
import { buildForest, placeTrees, type TreeInstance } from './pinepeakForest';
import { buildRocks, placeRocks, type RockInstance } from './pinepeakRocks';
import { buildPisteFurniture } from './pinepeakPisteFurniture';
import {
  kickerColliders,
  netColliders,
} from '../../../simulation/mountain/pinepeak/pinepeakFeatures';
import { buildKickers, buildTokens } from './pinepeakFeaturesMesh';
import {
  buildPlazaLife,
  buildVillage,
  villageBuildings,
  type BuildingFilter,
  type BuildingFootprint,
  type VillageBuilding,
} from './pinepeakVillage';
import { CORE_BOUNDS, SUMMIT_Y } from '../../../simulation/mountain/pinepeak/pinepeakLayout';
import {
  addLiftTowerColliders,
  addRockColliders,
  addTreeColliders,
  ObstacleColliderBuilder,
} from './pinepeakColliders';

/**
 * Deterministic scenery placement, computed ONCE per session and shared by
 * the physics obstacles (before the Simulation exists) and the visuals.
 */
export interface PinePeakScenery {
  trees: { core: TreeInstance[]; far: TreeInstance[] };
  rocks: RockInstance[];
  buildings: BuildingFootprint[];
  /** Chalet specs + their collider boxes (computed once, shared by both). */
  village: VillageBuilding[];
  obstacles: TrimeshDesc;
}

/** Buildings never stand on (or within 10 m of) a groomed piste. */
function pisteCorridorFilter(mountain: PinePeakMountain): BuildingFilter {
  const { grid } = mountain.terrain;
  return (x, z, radius) => {
    const reach = radius + 10;
    for (let dz = -reach; dz <= reach; dz += grid.cellSize) {
      for (let dx = -reach; dx <= reach; dx += grid.cellSize) {
        if (dx * dx + dz * dz > reach * reach) continue;
        const c = Math.round((x + dx - grid.originX) / grid.cellSize);
        const r = Math.round((z + dz - grid.originZ) / grid.cellSize);
        if (c < 0 || r < 0 || c >= grid.cols || r >= grid.rows) continue;
        if (grid.groomed[r * grid.cols + c]! > 0) return true;
      }
    }
    return false;
  };
}

export function placePinePeakScenery(mountain: PinePeakMountain): PinePeakScenery {
  const village = villageBuildings(mountain.terrain.heightAt, pisteCorridorFilter(mountain));
  const buildings = village.map((b) => b.footprint);
  const keepOut = buildings.map((b) => ({
    x: b.x,
    z: b.z,
    radius: Math.hypot(b.width, b.depth) / 2 + 5,
  }));
  const trees = placeTrees(mountain.terrain, mountain.definition.lifts, keepOut);
  const liftSegments = mountain.definition.lifts.map((l) => {
    const a = l.path[0]!;
    const b = l.path[l.path.length - 1]!;
    return [a.x, a.z, b.x, b.z] as const;
  });
  const rocks = placeRocks(mountain.terrain, liftSegments).filter(
    (r) => !keepOut.some((o) => Math.hypot(r.x - o.x, r.z - o.z) < o.radius + r.scale),
  );
  const builder = new ObstacleColliderBuilder();
  for (const b of buildings) builder.addBox(b.x, b.y, b.z, b.width, b.height, b.depth, b.yaw);
  addTreeColliders(builder, trees.core);
  addRockColliders(builder, rocks);
  addLiftTowerColliders(builder, mountain.definition.lifts, mountain.terrain.heightAt, CABLE_GAP_M);
  const kickers = kickerColliders(mountain.kickers, mountain.terrain.heightAt);
  builder.addTrimesh(kickers);
  builder.addTrimesh(netColliders(mountain.nets, mountain.terrain.heightAt));
  return { trees, rocks, buildings, village, obstacles: builder.build() };
}

/**
 * Assembles every PinePeak visual behind the renderer's WorldVisuals seam.
 * Each layer is its own module; this file only composes them.
 */
export function buildPinePeakWorld(
  mountain: PinePeakMountain,
  scenery: PinePeakScenery,
  chairCountOf: (liftId: string) => number,
): WorldVisuals {
  const root = new THREE.Group();
  root.name = 'pinepeak-world';
  const disposers: Array<() => void> = [];
  const updaters: Array<(camera: THREE.Camera) => void> = [];

  const terrain = buildPinePeakTerrain(mountain.terrain);
  root.add(terrain.group);
  disposers.push(() => terrain.dispose());

  const forest = buildForest(
    renderQuality() === 'low' ? { core: scenery.trees.core, far: [] } : scenery.trees,
  );
  root.add(forest.group);
  disposers.push(() => forest.dispose());
  updaters.push((camera) => forest.update(camera));

  const rocks = buildRocks(scenery.rocks);
  root.add(rocks.group);
  disposers.push(() => rocks.dispose());

  const heightAt = mountain.terrain.heightAt;
  const village = buildVillage(scenery.village);
  root.add(village.group);
  disposers.push(() => village.dispose());
  // Summit Express exists in every layout (LIFTS is static data); its bottom
  // station IS the lift-queue point.
  const express = mountain.definition.lifts.find((l) => l.id === 'summit-express')!;
  const life = buildPlazaLife(heightAt, express.path[0]!);
  root.add(life.group);
  disposers.push(() => life.dispose());

  const furniture = buildPisteFurniture(
    mountain.definition,
    mountain.terrain.pisteProfiles,
    mountain.nets,
    heightAt,
  );
  root.add(furniture.group);
  disposers.push(() => furniture.dispose());

  const kickers = buildKickers(mountain.kickers, heightAt);
  root.add(kickers.group);
  disposers.push(() => kickers.dispose());
  const tokens = buildTokens(mountain.tokens);
  root.add(tokens.group);
  disposers.push(() => tokens.dispose());
  updaters.push(() => tokens.update());

  const lifts = new Map<string, LiftChairView>();
  for (const lift of mountain.definition.lifts) {
    const visuals = new PinePeakLiftVisuals(lift, chairCountOf(lift.id), heightAt);
    root.add(visuals.group);
    lifts.set(lift.id, visuals);
    disposers.push(() => visuals.dispose());
  }

  return {
    root,
    lifts,
    setCollectedTokens: (ids) => tokens.setCollected(ids),
    // Core footprint + headroom above the summit (derived, never duplicated).
    bounds: { ...CORE_BOUNDS, minY: 0, maxY: SUMMIT_Y + 60 },
    update(camera) {
      for (const u of updaters) u(camera);
    },
    dispose() {
      for (const d of disposers) d();
      root.removeFromParent();
    },
  };
}

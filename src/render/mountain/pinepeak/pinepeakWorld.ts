import * as THREE from 'three';
import type { TrimeshDesc } from '../../../physics/PhysicsWorld';
import type { PinePeakMountain } from '../../../simulation/mountain/pinepeak/pinepeakMountain';
import type { LiftChairView, WorldVisuals } from '../../Renderer';
import { buildPinePeakTerrain } from './pinepeakTerrainMesh';
import { CABLE_GAP_M, PinePeakLiftVisuals } from './pinepeakLifts';
import { buildForest, placeTrees, type TreeInstance } from './pinepeakForest';
import { buildRocks, placeRocks, type RockInstance } from './pinepeakRocks';
import { buildPisteFurniture } from './pinepeakPisteFurniture';
import {
  kickerColliders,
  netColliders,
} from '../../../simulation/mountain/pinepeak/pinepeakFeatures';
import { buildKickers, buildTokens } from './pinepeakFeaturesMesh';
import { buildVillage, villageFootprints, type BuildingFootprint } from './pinepeakVillage';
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
  obstacles: TrimeshDesc;
}

export function placePinePeakScenery(mountain: PinePeakMountain): PinePeakScenery {
  const buildings = villageFootprints(mountain.terrain.heightAt);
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
  return { trees, rocks, buildings, obstacles: builder.build() };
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

  const forest = buildForest(scenery.trees);
  root.add(forest.group);
  disposers.push(() => forest.dispose());
  updaters.push((camera) => forest.update(camera));

  const rocks = buildRocks(scenery.rocks);
  root.add(rocks.group);
  disposers.push(() => rocks.dispose());

  const heightAt = mountain.terrain.heightAt;
  const village = buildVillage(heightAt);
  root.add(village.group);
  disposers.push(() => village.dispose());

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
    bounds: { minX: -1500, maxX: 1500, minY: 0, maxY: 700, minZ: -1300, maxZ: 1150 },
    update(camera) {
      for (const u of updaters) u(camera);
    },
    dispose() {
      for (const d of disposers) d();
      root.removeFromParent();
    },
  };
}

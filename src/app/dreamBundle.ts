import * as THREE from 'three';
import type { Group as ThreeGroup } from 'three';
import {
  buildDreamPeaks,
  dreamHeight,
  type DreamMountainSource,
} from '../simulation/mountain/dream/dreamMountain';
import { spawnById } from '../simulation/mountain/MountainDefinition';
import { createMeshMountainWorld } from '../simulation/mountain/loader/MeshMountainWorld';
import { buildDreamDressing } from '../render/mountain/dream/dreamLibrary';
import { bakeObstacleCollider, mergeObstacleColliders } from '../render/mountain/terrainProps';
import { extractMeshTerrain } from '../render/mountain/MeshTerrain';
import type { TrimeshDesc } from '../physics/PhysicsWorld';
import type { MountainDefinition } from '../simulation/mountain/MountainDefinition';
import type { MountainBundle } from './mountainBundle';

/**
 * One ground-seated cylinder per interior lift tower (P11: towers are solid).
 * Cable path points carry +12 m clearance, so towers re-seat on the terrain
 * via the procedural height function (dream-only content).
 */
function bakeTowerColliders(definition: MountainDefinition): TrimeshDesc | null {
  const template = new THREE.CylinderGeometry(0.5, 0.7, 16, 8).toNonIndexed();
  const srcPos = template.attributes.position!;
  const vertsPerTower = srcPos.count;
  const towers: Array<{ x: number; z: number }> = [];
  for (const lift of definition.lifts) {
    for (let i = 1; i < lift.path.length - 1; i++) {
      const pt = lift.path[i]!;
      towers.push({ x: pt.x, z: pt.z });
    }
  }
  if (towers.length === 0) return null;
  const positions = new Float32Array(vertsPerTower * 3 * towers.length);
  const indices = new Uint32Array(vertsPerTower * towers.length);
  let v = 0;
  for (const tower of towers) {
    const baseY = dreamHeight(tower.x, tower.z);
    for (let i = 0; i < vertsPerTower; i++) {
      positions[v * 3] = srcPos.getX(i) + tower.x;
      positions[v * 3 + 1] = srcPos.getY(i) + baseY + 8;
      positions[v * 3 + 2] = srcPos.getZ(i) + tower.z;
      indices[v] = v;
      v++;
    }
  }
  template.dispose();
  return { positions, indices };
}

export interface DreamBundleOptions {
  /** Terrain source (single-flight loader owned by the GameApp). */
  terrain: Promise<DreamMountainSource>;
  /** Blender-authored template library (single-flight; rejection aborts the
   *  bundle — same failure surface the old inline assembly had). */
  library: Promise<ThreeGroup>;
  /** Startup stage markers (document.title `STG:*` diagnostics). */
  onStage?: (label: string) => void;
}

/**
 * THE game mountain (P11) as a bundle: terrain mesh + El Colorado's real
 * piste traces, village dressing, solid props (pines/rocks/fences + village
 * + lift towers) and the intermediate mist band — all assembly details live
 * here, behind the MountainBundle interface.
 */
export async function buildDreamBundle(options: DreamBundleOptions): Promise<MountainBundle> {
  const stage = options.onStage ?? (() => {});

  stage('STG:dream-await-bundle');
  const source = await options.terrain;
  stage('STG:dream-extract');
  const meshTerrain = extractMeshTerrain(source.scene, source.definition, { smoothGroom: false });
  const definition = source.definition;

  stage('STG:dream-await-library');
  const library = await options.library;
  stage('STG:dream-dressing');
  let dressing: ThreeGroup | null = null;
  let dressingCollider: TrimeshDesc | null = null;
  if (library) {
    dressing = buildDreamDressing(library);
    dressing.updateMatrixWorld(true);
    dressingCollider = bakeObstacleCollider(dressing);
  }

  // Static obstacle colliders (P11, user call): props + village + one
  // cylinder per interior lift tower.
  const worldSetup = createMeshMountainWorld(
    meshTerrain.collider,
    spawnById(definition, 'spawn-summit-plaza')!.position,
    mergeObstacleColliders([
      meshTerrain.propsCollider,
      dressingCollider,
      bakeTowerColliders(definition),
    ]),
  );

  return {
    definition,
    worldSetup,
    attach(renderer, chairCountOf) {
      renderer.addMeshMountainWorld(meshTerrain, definition, chairCountOf);
      if (dressing) renderer.addObject(dressing);
      renderer.addObject(buildDreamPeaks());
      // Intermediate mist band (P11): closes the view in so the run reads as
      // high alpine; the overview key still pushes the fog out to 16 km.
      renderer.setFogRange(480, 5400);
    },
  };
}

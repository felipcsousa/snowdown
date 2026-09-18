import * as THREE from 'three';
import type { Group as ThreeGroup } from 'three';
import type { DreamMountainSource } from '../simulation/mountain/dream/dreamMountain';
import { spawnById } from '../simulation/mountain/MountainDefinition';
import { towerIndicesAlong } from '../simulation/mountain/LiftPath';
import { buildMountainDefinition } from '../simulation/mountain/loader/MountainLoader';
import type { MountainSourceBundle } from '../simulation/mountain/loader/MountainSourceData';
import { createMeshMountainWorld } from '../simulation/mountain/loader/MeshMountainWorld';
import { buildDreamDressing } from '../render/mountain/dream/dreamLibrary';
import { bakeObstacleCollider, mergeObstacleColliders } from '../render/mountain/terrainProps';
import { extractMeshTerrain } from '../render/mountain/MeshTerrain';
import { TerrainHeightQuery } from '../render/mountain/HeightQuery';
import { AssetManager } from '../assets/AssetManager';
import { dreamMountainManifest } from '../assets/AssetManifest';
import type { TrimeshDesc } from '../physics/PhysicsWorld';
import type { MountainDefinition } from '../simulation/mountain/MountainDefinition';
import type { MountainBundle } from './mountainBundle';

/**
 * Loads the Blender-authored DREAM bundle (P12.2): terrain GLB + the three
 * metadata files, parsed into the runtime definition by the MountainLoader —
 * the exact path El Colorado uses (ADR-019/020). The frozen procedural
 * bootstrap only lives on as test fixture and extraction contract.
 */
export async function loadDreamMountainSource(): Promise<DreamMountainSource> {
  const assets = new AssetManager(dreamMountainManifest);
  await assets.loadAll();
  const scene = assets.get('mountain-dream-terrain') as ThreeGroup;
  const bundle: MountainSourceBundle = {
    mountainId: 'dream',
    pistes: assets.get('mountain-dream-pistes') as unknown as MountainSourceBundle['pistes'],
    lifts: assets.get('mountain-dream-lifts') as unknown as MountainSourceBundle['lifts'],
    gameplay: assets.get('mountain-dream-gameplay') as unknown as MountainSourceBundle['gameplay'],
  };
  return { scene, definition: buildMountainDefinition(bundle) };
}

/**
 * One ground-seated cylinder per interior lift tower (P11: towers are solid).
 * Towers are spaced ~110 m along the haul line (the exported path is
 * resampled at 14 m for cable fidelity — one collider per sample would be a
 * picket fence, not a chairlift).
 */
function bakeTowerColliders(
  definition: MountainDefinition,
  query: TerrainHeightQuery,
): TrimeshDesc | null {
  const template = new THREE.CylinderGeometry(0.5, 0.7, 16, 8).toNonIndexed();
  const srcPos = template.attributes.position!;
  const vertsPerTower = srcPos.count;
  const towers: Array<{ x: number; z: number }> = [];
  for (const lift of definition.lifts) {
    for (const index of towerIndicesAlong(lift.path.length)) {
      const pt = lift.path[index]!;
      towers.push({ x: pt.x, z: pt.z });
    }
  }
  if (towers.length === 0) return null;
  const positions = new Float32Array(vertsPerTower * 3 * towers.length);
  const indices = new Uint32Array(vertsPerTower * towers.length);
  let v = 0;
  for (const tower of towers) {
    const baseY = query.heightAt(tower.x, tower.z);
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
 * THE game mountain (P12.2) as a bundle: Blender-authored terrain GLB
 * (visual + collider from the same buffers, ADR-019), El Colorado's real
 * piste traces groomed into the surface, village dressing seated on the
 * loaded mesh, solid props (pines/rocks/fences + village + lift towers) and
 * the intermediate mist band — all assembly details live here, behind the
 * MountainBundle interface.
 */
export async function buildDreamBundle(options: DreamBundleOptions): Promise<MountainBundle> {
  const stage = options.onStage ?? (() => {});

  stage('STG:dream-await-bundle');
  const source = await options.terrain;
  stage('STG:dream-extract');
  // The authored mesh is groom-quality by construction (analytic bootstrap +
  // Blender passes); skipping the runtime Laplacian groom keeps boot fast.
  const meshTerrain = extractMeshTerrain(source.scene, source.definition, { smoothGroom: false });
  const definition = source.definition;
  // Fast load-time surface queries (dressing/tower seating) — bucketed
  // triangle hash over the same collider buffers, no full-mesh raycasts.
  const heightQuery = new TerrainHeightQuery(
    meshTerrain.collider.positions,
    meshTerrain.collider.indices,
  );
  meshTerrain.groundYAt = (x, z) => heightQuery.heightAt(x, z);

  stage('STG:dream-await-library');
  const library = await options.library;
  stage('STG:dream-dressing');
  let dressing: ThreeGroup | null = null;
  let dressingCollider: TrimeshDesc | null = null;
  if (library) {
    dressing = buildDreamDressing(library, (x, z) => heightQuery.heightAt(x, z));
    dressing.updateMatrixWorld(true);
    dressingCollider = bakeObstacleCollider(dressing);
  }

  // Static obstacle colliders (P11, user call): props + village + one
  // cylinder per interior lift tower (~110 m spacing).
  const worldSetup = createMeshMountainWorld(
    meshTerrain.collider,
    spawnById(definition, 'spawn-summit-plaza')!.position,
    mergeObstacleColliders([
      meshTerrain.propsCollider,
      dressingCollider,
      bakeTowerColliders(definition, heightQuery),
    ]),
  );

  return {
    definition,
    worldSetup,
    attach(renderer, chairCountOf) {
      renderer.addMeshMountainWorld(meshTerrain, definition, chairCountOf);
      if (dressing) renderer.addObject(dressing);
      // P12.4: clean alpine air (look dev aprovado) — a perspectiva aérea
      // progressiva é trabalho dos layers do horizonte; a névoa do gameplay
      // só fecha o fundo. O F5 continua empurrando para 16 km (FogRestore).
      renderer.setFogRange(1400, 12000);
    },
  };
}

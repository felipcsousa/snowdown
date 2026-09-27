import type * as THREE from 'three';
import { buildDreamTerrain } from '../../src/simulation/mountain/dream/dreamMountain';
import { extractMeshTerrain, type MeshTerrain } from '../../src/render/mountain/MeshTerrain';
import { buildMountainDefinition } from '../../src/simulation/mountain/loader/MountainLoader';
import type { MountainSourceBundle } from '../../src/simulation/mountain/loader/MountainSourceData';
import type { MountainDefinition } from '../../src/simulation/mountain/MountainDefinition';

/**
 * Loads the DREAM mountain content for tests. P12.2: the authored surface is
 * the Blender-exported bundle (public/assets/mountains/dream/) when present;
 * until the export lands, the frozen procedural bootstrap provides both the
 * scene and the definition so connectivity/ride tests run unchanged across
 * the swap (same ids, same anchors).
 */

export interface DreamContent {
  source: MountainSourceBundle | null;
  definition: MountainDefinition;
  terrain: MeshTerrain;
  scene: THREE.Group;
}

let cached: Promise<DreamContent> | null = null;

export function loadDreamContent(): Promise<DreamContent> {
  cached ??= (async () => {
    const authored = await loadAuthoredBundle();
    if (authored) {
      const definition = buildMountainDefinition(authored.bundle);
      const terrain = extractMeshTerrain(authored.scene, definition, { smoothGroom: true });
      return { source: authored.bundle, definition, terrain, scene: authored.scene };
    }
    const source = buildDreamTerrain();
    const terrain = extractMeshTerrain(source.scene, source.definition, { smoothGroom: false });
    return {
      source: null,
      definition: source.definition,
      terrain,
      scene: source.scene,
    };
  })();
  return cached;
}

async function loadAuthoredBundle(): Promise<{
  scene: THREE.Group;
  bundle: MountainSourceBundle;
} | null> {
  // Authored bundle lands with the Blender export (Phase D). Kept behind a
  // dynamic probe so the helper is the single switch point.
  try {
    const fs = await import('node:fs');
    const path = await import('node:path');
    const dir = path.resolve(
      path.dirname(new URL(import.meta.url).pathname),
      '../../public/assets/mountains/dream',
    );
    if (!fs.existsSync(path.join(dir, 'terrain.glb'))) return null;
    const { GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js');
    const readJson = (name: string): unknown =>
      JSON.parse(fs.readFileSync(path.join(dir, name), 'utf-8'));
    const buffer = fs.readFileSync(path.join(dir, 'terrain.glb'));
    const arrayBuffer = buffer.buffer.slice(
      buffer.byteOffset,
      buffer.byteOffset + buffer.byteLength,
    );
    const scene = await new Promise<THREE.Group>((resolvePromise, reject) => {
      new GLTFLoader().parse(arrayBuffer, '', (gltf) => resolvePromise(gltf.scene), reject);
    });
    return {
      scene,
      bundle: {
        mountainId: 'dream',
        pistes: readJson('pistes.json'),
        lifts: readJson('lifts.json'),
        gameplay: readJson('gameplay.json'),
      } as unknown as MountainSourceBundle,
    };
  } catch {
    return null;
  }
}

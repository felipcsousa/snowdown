import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import type * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { buildMountainDefinition } from '../../src/simulation/mountain/loader/MountainLoader';
import type {
  GameplaySourceFile,
  LiftsSourceFile,
  MountainSourceBundle,
  PistesSourceFile,
} from '../../src/simulation/mountain/loader/MountainSourceData';
import { extractMeshTerrain, type MeshTerrain } from '../../src/render/mountain/MeshTerrain';
import type { MountainDefinition } from '../../src/simulation/mountain/MountainDefinition';

/**
 * Loads the REAL Blender-exported El Colorado content from public/ (P9 §45).
 * No network: files come straight from disk; the GLB is parsed with
 * GLTFLoader.parse (CPU-only, no WebGL).
 */

const EXPORT_DIR = resolve(dirname(new URL(import.meta.url).pathname), '../../public/assets/mountains/el-colorado');

function readJson(name: string): unknown {
  return JSON.parse(readFileSync(resolve(EXPORT_DIR, name), 'utf-8'));
}

function parseGltfScene(): Promise<THREE.Group> {
  const buffer = readFileSync(resolve(EXPORT_DIR, 'terrain.glb'));
  const arrayBuffer = buffer.buffer.slice(
    buffer.byteOffset,
    buffer.byteOffset + buffer.byteLength,
  );
  return new Promise((resolvePromise, reject) => {
    new GLTFLoader().parse(
      arrayBuffer,
      '',
      (gltf) => resolvePromise(gltf.scene),
      (error) => reject(error),
    );
  });
}

export interface ElColoradoContent {
  source: MountainSourceBundle;
  definition: MountainDefinition;
  terrain: MeshTerrain;
}

let cached: Promise<ElColoradoContent> | null = null;

/** Loads and caches the exported bundle (one GLB parse per test run). */
export function loadElColoradoContent(): Promise<ElColoradoContent> {
  cached ??= (async () => {
    const source: MountainSourceBundle = {
      mountainId: 'el-colorado',
      pistes: readJson('pistes.json') as PistesSourceFile,
      lifts: readJson('lifts.json') as LiftsSourceFile,
      gameplay: readJson('gameplay.json') as GameplaySourceFile,
    };
    const definition = buildMountainDefinition(source);
    const terrain = extractMeshTerrain(await parseGltfScene(), definition);
    return { source, definition, terrain };
  })();
  return cached;
}

import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import type { AssetEntry } from './AssetManifest';

export type LoadedAsset = THREE.Group | THREE.Texture | JsonAsset;

/** Parsed JSON document (mountain metadata, P9). */
export interface JsonAsset {
  readonly [key: string]: unknown;
}

export type AssetProgress = (loaded: number, total: number) => void;

/**
 * Loads and caches manifest assets. Kept deliberately small until the real
 * pipeline (compression, caching, progressive streams) lands.
 */
export class AssetManager {
  private readonly loaded = new Map<string, LoadedAsset>();
  private readonly gltfLoader = new GLTFLoader();
  private readonly textureLoader = new THREE.TextureLoader();

  constructor(private readonly entries: readonly AssetEntry[]) {}

  async loadAll(onProgress?: AssetProgress): Promise<void> {
    const total = this.entries.length;
    let done = 0;
    for (const entry of this.entries) {
      const asset = await this.loadOne(entry);
      this.loaded.set(entry.id, asset);
      done += 1;
      onProgress?.(done, total);
    }
  }

  get(id: string): LoadedAsset {
    const asset = this.loaded.get(id);
    if (!asset) throw new Error(`AssetManager: asset "${id}" was not loaded`);
    return asset;
  }

  has(id: string): boolean {
    return this.loaded.has(id);
  }

  private async loadOne(entry: AssetEntry): Promise<LoadedAsset> {
    switch (entry.type) {
      case 'glb': {
        const gltf = await this.gltfLoader.loadAsync(entry.url);
        return gltf.scene;
      }
      case 'texture':
        return this.textureLoader.loadAsync(entry.url);
      case 'json': {
        const response = await fetch(entry.url);
        if (!response.ok) {
          throw new Error(`AssetManager: falha ao carregar "${entry.url}" (${response.status})`);
        }
        return (await response.json()) as JsonAsset;
      }
    }
  }
}

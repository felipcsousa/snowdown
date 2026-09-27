import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import type { AssetEntry } from './AssetManifest';

export type LoadedAsset = THREE.Group | THREE.Texture | JsonAsset;

/** Parsed JSON document (mountain metadata, P9). */
export interface JsonAsset {
  readonly [key: string]: unknown;
}

export type AssetProgress = (loaded: number, total: number) => void;

/** Injectable per-type loaders (tests stub these; defaults hit the network). */
export interface AssetLoadAdapters {
  loadGlb?: (url: string) => Promise<LoadedAsset>;
  loadTexture?: (url: string) => Promise<LoadedAsset>;
  loadJson?: (url: string) => Promise<LoadedAsset>;
}

/**
 * Loads and caches manifest assets. Kept deliberately small until the real
 * pipeline (compression, caching, progressive streams) lands.
 *
 * `load` (P12.1 D) loads and caches ONE entry — the priority/fallback chains
 * (e.g. the character model) use it so a failure of an alternative never
 * aborts assets that are already available, and only the entries actually
 * needed are fetched. `loadAll` keeps the all-or-nothing batch contract the
 * mountain manifests use.
 */
export class AssetManager {
  private readonly loaded = new Map<string, LoadedAsset>();
  private readonly gltfLoader = new GLTFLoader();
  private readonly textureLoader = new THREE.TextureLoader();
  private readonly adapters: Required<AssetLoadAdapters>;

  constructor(
    private readonly entries: readonly AssetEntry[],
    adapters?: AssetLoadAdapters,
  ) {
    this.adapters = {
      loadGlb:
        adapters?.loadGlb ??
        (async (url) => {
          const gltf = await this.gltfLoader.loadAsync(url);
          // Clips live on the glTF root, not the scene: carry them along so
          // consumers (the skinned rider) receive a self-contained Group.
          gltf.scene.animations = gltf.animations;
          return gltf.scene;
        }),
      loadTexture: adapters?.loadTexture ?? ((url) => this.textureLoader.loadAsync(url)),
      loadJson:
        adapters?.loadJson ??
        (async (url) => {
          const response = await fetch(url);
          if (!response.ok) {
            throw new Error(`AssetManager: falha ao carregar "${url}" (${response.status})`);
          }
          return (await response.json()) as JsonAsset;
        }),
    };
  }

  async loadAll(onProgress?: AssetProgress): Promise<void> {
    const total = this.entries.length;
    let done = 0;
    for (const entry of this.entries) {
      await this.load(entry);
      done += 1;
      onProgress?.(done, total);
    }
  }

  /** Loads and caches one entry (deduped by id — a second call replays it). */
  async load(entry: AssetEntry): Promise<LoadedAsset> {
    const cached = this.loaded.get(entry.id);
    if (cached) return cached;
    const asset = await this.loadOne(entry);
    this.loaded.set(entry.id, asset);
    return asset;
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
      case 'glb':
        return this.adapters.loadGlb(entry.url);
      case 'texture':
        return this.adapters.loadTexture(entry.url);
      case 'json':
        return this.adapters.loadJson(entry.url);
    }
  }
}
